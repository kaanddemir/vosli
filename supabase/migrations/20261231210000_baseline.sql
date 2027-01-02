-- Vosli in the cloud, whole: the learner's library, synchronization, accounts and the limits that protect the project.
-- docs/synchronization.md decides; src/data/sync/transport.ts holds the other side of the format.
--
-- Nothing here is reachable from outside but the five functions in public: the schema vosli is not served, and no role of the
-- browser may use it.
--
-- Every function names where it looks things up: first in the system, and last in the schema of temporary objects. An empty
-- path is not enough, since PostgreSQL then looks for the names of types among the temporary objects first.

create schema vosli;
revoke all on schema vosli from public;

-- Owns the functions a session may call and nothing else. It has no login, and Row Level Security applies to it.
create role vosli_sync nologin noinherit nobypassrls;
grant usage on schema vosli to vosli_sync;

/* What a device may send. The same rules as src/core and src/data/backupRules.ts; tests/backend compares the two. */

-- The articles of a learning language, or null if there is no such language. The only place that names them, so
-- another language is one more line here.
create function vosli.articles_of(language text) returns text[]
language sql immutable parallel safe set search_path = pg_catalog, pg_temp
return case language when 'de' then array['der', 'die', 'das'] when 'en' then array[]::text[] when 'other' then array[]::text[] end;

-- What JavaScript takes for a space: \s and trim().
create function vosli.normal_text(value text) returns text
language sql immutable strict parallel safe set search_path = pg_catalog, pg_temp
return regexp_replace(
  regexp_replace(normalize(value, nfc), '[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+', ' ', 'g'),
  '^ | $', '', 'g');

-- src/core/identity.ts
create function vosli.identity_of(term text, article text, sense_tag text) returns text
language plpgsql immutable parallel safe set search_path = pg_catalog, pg_temp as $$
begin
  return rtrim(regexp_replace(vosli.normal_text(term), '[?!]+$', ''), ' ')
    || '|' || coalesce(article, '')
    || case when sense_tag <> '' then '|' || vosli.normal_text(sense_tag) else '' end;
end
$$;

-- An identity key is longer than an index entry may be, so its hash is indexed. The text of a database never changes
-- its encoding, which is all that keeps convert_to from being immutable.
create function vosli.hash_of(value text) returns bytea
language sql immutable strict parallel safe set search_path = pg_catalog, pg_temp as $$
  select sha256(convert_to(value, 'UTF8'))
$$;

-- UTF-16 units, which JavaScript counts: a character beyond the first 65,536 is two.
create function vosli.units(value text) returns integer
language sql immutable strict parallel safe set search_path = pg_catalog, pg_temp
return case when octet_length(value) = char_length(value) then char_length(value)
  else char_length(value) + char_length(regexp_replace(value, '[^\U00010000-\U0010ffff]', '', 'g')) end;

-- src/core/limits.ts: after NFC, which makes no text more than three times as long.
create function vosli.fits(value text) returns boolean
language sql immutable parallel safe set search_path = pg_catalog, pg_temp
return value is null or octet_length(value) <= 600 or (octet_length(value) <= 24000 and vosli.units(normalize(value, nfc)) <= 2000);

create function vosli.is_id(value jsonb) returns boolean
language sql immutable parallel safe set search_path = pg_catalog, pg_temp
return coalesce(jsonb_typeof(value) = 'string' and value #>> '{}' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false);

create function vosli.is_whole(value jsonb, lowest bigint, highest bigint) returns boolean
language sql immutable parallel safe set search_path = pg_catalog, pg_temp
return case when jsonb_typeof(value) = 'number' then value::numeric between lowest and highest and value::numeric = trunc(value::numeric) else false end;

-- The key by which devices name a record (src/data/sync/records.ts).
create function vosli.key_of(entity text, r jsonb) returns text
language sql immutable parallel safe set search_path = pg_catalog, pg_temp as $$
  select case entity
    when 'cards' then concat(r ->> 'wordId', '/', r ->> 'track')
    when 'collectionMembers' then concat(r ->> 'collectionId', '/', r ->> 'wordId')
    when 'importRows' then concat(r ->> 'sourceId', '/', r ->> 'page', '/', r ->> 'rowIndex', '/', r ->> 'wordId')
    when 'meta' then r ->> 'key'
    else r ->> 'id' end
$$;

create function vosli.is_key(entity text, key text) returns boolean
language plpgsql immutable parallel safe set search_path = pg_catalog, pg_temp as $$
declare
  id constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
begin
  return coalesce(case
    when entity in ('words', 'collections', 'sources', 'reviewLogs') then key ~ ('^' || id || '$')
    when entity = 'cards' then key ~ ('^' || id || '/(to_meaning|to_word|article)$')
    when entity = 'collectionMembers' then key ~ ('^' || id || '/' || id || '$')
    when entity = 'importRows' then key ~ ('^' || id || '/(0|[1-9][0-9]{0,9})/(0|[1-9][0-9]{0,9})/' || id || '$')
      and split_part(key, '/', 2)::bigint <= 2147483647 and split_part(key, '/', 3)::bigint <= 2147483647
    when entity = 'meta' then key in ('dailyGoal', 'goalHistory', 'dictionaryDismissals') end, false);
end
$$;

-- Why a record cannot be taken: 'invalid', 'too_large' or 'future'. Null if it can. The names of the tables and fields
-- are those of the device. The rules stand in one function instead of a call for each field: a function with a search path is
-- entered by itself each time, which on the smallest server took most of the time of a large request.
create function vosli.problem_of(entity text, r jsonb, present bigint) returns text
language plpgsql immutable parallel safe set search_path = pg_catalog, pg_temp as $$
declare
  latest constant bigint := present + 86400000;
  id_form constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  -- Anything but what JavaScript takes for a space.
  filled constant text := '[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]';
  articles text[];
  meanings jsonb;
  are_filled boolean;
  are_fitting boolean;
  f jsonb;
begin
  if r is null or jsonb_typeof(r) <> 'object' then
    return 'invalid';
  end if;
  case entity
    when 'words' then
      articles := vosli.articles_of(r ->> 'language');
      meanings := r -> 'meanings';
      if (r - array['id', 'language', 'identityKey', 'term', 'article', 'pos', 'plural', 'meanings', 'senseTag', 'favoritedAt', 'createdAt', 'updatedAt'] = '{}'
        and jsonb_typeof(r -> 'id') = 'string' and r ->> 'id' ~ id_form
        and jsonb_typeof(r -> 'language') = 'string' and articles is not null
        and jsonb_typeof(r -> 'identityKey') = 'string'
        and jsonb_typeof(r -> 'term') = 'string' and r ->> 'term' ~ filled
        and jsonb_typeof(r -> 'pos') = 'string' and r ->> 'pos' in ('noun', 'verb', 'adjective', 'adverb', 'phrase', 'other')
        and (r -> 'article' = 'null' or (jsonb_typeof(r -> 'article') = 'string' and r ->> 'article' = any (articles)))
        and (r -> 'plural' = 'null' or jsonb_typeof(r -> 'plural') = 'string')
        and (r -> 'senseTag' = 'null' or jsonb_typeof(r -> 'senseTag') = 'string')
        and (r -> 'favoritedAt' = 'null' or case when jsonb_typeof(r -> 'favoritedAt') = 'number' then (r -> 'favoritedAt')::numeric between 0 and 253402300799999 and (r -> 'favoritedAt')::numeric = trunc((r -> 'favoritedAt')::numeric) else false end)
        and case when jsonb_typeof(r -> 'createdAt') = 'number' then (r -> 'createdAt')::numeric between 0 and 253402300799999 and (r -> 'createdAt')::numeric = trunc((r -> 'createdAt')::numeric) else false end
        and case when jsonb_typeof(r -> 'updatedAt') = 'number' then (r -> 'updatedAt')::numeric between 0 and 253402300799999 and (r -> 'updatedAt')::numeric = trunc((r -> 'updatedAt')::numeric) else false end
        and jsonb_typeof(meanings) = 'array') is not true then
        return 'invalid';
      end if;
      if jsonb_array_length(meanings) > 1000 then
        return 'too_large';
      end if;
      select coalesce(bool_and(jsonb_typeof(m) = 'string' and m #>> '{}' ~ filled), true), coalesce(bool_and((m #>> '{}' is null or octet_length(m #>> '{}') <= 600 or vosli.fits(m #>> '{}'))), true)
        into are_filled, are_fitting from jsonb_array_elements(meanings) m;
      if not are_filled then
        return 'invalid';
      end if;
      -- 64 KB as JSON, less what isStorableWord sets aside for the other fields.
      if not (are_fitting and (r ->> 'term' is null or octet_length(r ->> 'term') <= 600 or vosli.fits(r ->> 'term')) and (r ->> 'plural' is null or octet_length(r ->> 'plural') <= 600 or vosli.fits(r ->> 'plural')) and (r ->> 'senseTag' is null or octet_length(r ->> 'senseTag') <= 600 or vosli.fits(r ->> 'senseTag')))
        or octet_length((r -> 'identityKey')::text) + octet_length((r -> 'term')::text) + octet_length((r -> 'plural')::text)
          + octet_length((r -> 'senseTag')::text) + octet_length(meanings::text)
          - greatest(jsonb_array_length(meanings) - 1, 0) + 6 > 65024 then
        return 'too_large';
      end if;
      if r ->> 'identityKey' is distinct from vosli.identity_of(r ->> 'term', r ->> 'article', r ->> 'senseTag') then
        return 'invalid';
      end if;
      if (r ->> 'updatedAt')::bigint > latest then
        return 'future';
      end if;
    when 'cards' then
      f := r -> 'fsrs';
      if (r - array['wordId', 'track', 'fsrs', 'schedulerVersion'] = '{}'
        and jsonb_typeof(r -> 'wordId') = 'string' and r ->> 'wordId' ~ id_form
        and jsonb_typeof(r -> 'track') = 'string' and r ->> 'track' in ('to_meaning', 'to_word', 'article')
        and jsonb_typeof(r -> 'schedulerVersion') = 'string' and r ->> 'schedulerVersion' <> '' and (octet_length(r ->> 'schedulerVersion') <= 200 or vosli.units(r ->> 'schedulerVersion') <= 200)
        and jsonb_typeof(f) = 'object'
        and f - array['stability', 'difficulty', 'state', 'learningStep', 'dueAt', 'lastReviewAt', 'lastReviewDay'] = '{}'
        and jsonb_typeof(f -> 'stability') = 'number' and jsonb_typeof(f -> 'difficulty') = 'number'
        and case when jsonb_typeof(f -> 'dueAt') = 'number' then (f -> 'dueAt')::numeric between 0 and 253402300799999 and (f -> 'dueAt')::numeric = trunc((f -> 'dueAt')::numeric) else false end
        and case when jsonb_typeof(f -> 'state') = 'number' then (f -> 'state')::numeric between 0 and 3 and (f -> 'state')::numeric = trunc((f -> 'state')::numeric) else false end) is not true then
        return 'invalid';
      end if;
      -- isSupportedState: a new card has no memory and no answer, any other has both.
      if (case when f ->> 'state' = '0'
          then case when jsonb_typeof(f -> 'learningStep') = 'number' then (f -> 'learningStep')::numeric between 0 and 0 and (f -> 'learningStep')::numeric = trunc((f -> 'learningStep')::numeric) else false end and (f ->> 'stability')::numeric = 0 and (f ->> 'difficulty')::numeric = 0
            and f -> 'lastReviewAt' = 'null' and f -> 'lastReviewDay' = 'null'
          else case when jsonb_typeof(f -> 'learningStep') = 'number' then (f -> 'learningStep')::numeric between 0 and case f ->> 'state' when '1' then 1 else 0 end and (f -> 'learningStep')::numeric = trunc((f -> 'learningStep')::numeric) else false end
            and (f ->> 'stability')::numeric between 0.001 and 36500 and (f ->> 'difficulty')::numeric between 1 and 10
            and case when (case when jsonb_typeof(f -> 'lastReviewAt') = 'number' then (f -> 'lastReviewAt')::numeric between 0 and 253402300799999 and (f -> 'lastReviewAt')::numeric = trunc((f -> 'lastReviewAt')::numeric) else false end) and jsonb_typeof(f -> 'lastReviewDay') = 'number' then (f -> 'lastReviewDay')::numeric between (f -> 'lastReviewAt')::bigint / 86400000 - 1 and (f -> 'lastReviewAt')::bigint / 86400000 + 1 and (f -> 'lastReviewDay')::numeric = trunc((f -> 'lastReviewDay')::numeric) else false end end) is not true then
        return 'invalid';
      end if;
    when 'reviewLogs' then
      if (jsonb_typeof(r -> 'id') = 'string' and r ->> 'id' ~ id_form and jsonb_typeof(r -> 'wordId') = 'string' and r ->> 'wordId' ~ id_form
        and jsonb_typeof(r -> 'track') = 'string' and r ->> 'track' in ('to_meaning', 'to_word', 'article')
        and case when jsonb_typeof(r -> 'at') = 'number' then (r -> 'at')::numeric between 0 and 253402300799999 and (r -> 'at')::numeric = trunc((r -> 'at')::numeric) else false end
        and case r -> 'mode'
          when '"reset"' then r - array['id', 'mode', 'wordId', 'track', 'at'] = '{}'
          when '"practice"' then r - array['id', 'mode', 'wordId', 'track', 'at', 'result', 'hinted', 'retry'] = '{}'
          when '"scheduled"' then r - array['id', 'mode', 'wordId', 'track', 'at', 'result', 'hinted', 'retry', 'grade', 'day', 'wasNew', 'schedulerVersion'] = '{}'
            and jsonb_typeof(r -> 'grade') = 'string' and r ->> 'grade' in ('again', 'hard', 'good')
            and case when (case when jsonb_typeof(r -> 'at') = 'number' then (r -> 'at')::numeric between 0 and 253402300799999 and (r -> 'at')::numeric = trunc((r -> 'at')::numeric) else false end) and jsonb_typeof(r -> 'day') = 'number' then (r -> 'day')::numeric between (r -> 'at')::bigint / 86400000 - 1 and (r -> 'at')::bigint / 86400000 + 1 and (r -> 'day')::numeric = trunc((r -> 'day')::numeric) else false end and (r -> 'wasNew' is null or r -> 'wasNew' = 'true') and jsonb_typeof(r -> 'schedulerVersion') = 'string' and r ->> 'schedulerVersion' <> '' and (octet_length(r ->> 'schedulerVersion') <= 200 or vosli.units(r ->> 'schedulerVersion') <= 200)
          else false end
        and (r -> 'mode' = '"reset"' or (jsonb_typeof(r -> 'result') = 'string' and r ->> 'result' in ('correct', 'article_wrong', 'article_missing', 'capitalization', 'transliteration', 'typo', 'other_word', 'also_valid', 'unknown_accepted', 'wrong')
          and (r -> 'hinted' is null or r -> 'hinted' = 'true') and (r -> 'retry' is null or r -> 'retry' = 'true')))) is not true then
        return 'invalid';
      end if;
      if (r ->> 'at')::bigint > latest then
        return 'future';
      end if;
    when 'collections' then
      if (r - array['id', 'language', 'kind', 'name', 'position', 'sourceId', 'createdAt'] = '{}'
        and jsonb_typeof(r -> 'id') = 'string' and r ->> 'id' ~ id_form
        and jsonb_typeof(r -> 'language') = 'string' and vosli.articles_of(r ->> 'language') is not null
        and jsonb_typeof(r -> 'name') = 'string' and r ->> 'name' ~ filled
        and case when jsonb_typeof(r -> 'position') = 'number' then (r -> 'position')::numeric between 0 and 2147483647 and (r -> 'position')::numeric = trunc((r -> 'position')::numeric) else false end
        and case when jsonb_typeof(r -> 'createdAt') = 'number' then (r -> 'createdAt')::numeric between 0 and 253402300799999 and (r -> 'createdAt')::numeric = trunc((r -> 'createdAt')::numeric) else false end
        and case r -> 'kind' when '"pdf"' then jsonb_typeof(r -> 'sourceId') = 'string' and r ->> 'sourceId' ~ id_form when '"custom"' then r -> 'sourceId' = 'null' else false end) is not true then
        return 'invalid';
      end if;
      if not (r ->> 'name' is null or octet_length(r ->> 'name') <= 600 or vosli.fits(r ->> 'name')) then
        return 'too_large';
      end if;
    when 'collectionMembers' then
      if (r - array['collectionId', 'wordId', 'addedAt'] = '{}'
        and jsonb_typeof(r -> 'collectionId') = 'string' and r ->> 'collectionId' ~ id_form and jsonb_typeof(r -> 'wordId') = 'string' and r ->> 'wordId' ~ id_form and case when jsonb_typeof(r -> 'addedAt') = 'number' then (r -> 'addedAt')::numeric between 0 and 253402300799999 and (r -> 'addedAt')::numeric = trunc((r -> 'addedAt')::numeric) else false end) is not true then
        return 'invalid';
      end if;
    when 'sources' then
      if (r - array['id', 'language', 'fileName', 'fileHash', 'importedAt'] = '{}'
        and jsonb_typeof(r -> 'id') = 'string' and r ->> 'id' ~ id_form
        and jsonb_typeof(r -> 'language') = 'string' and vosli.articles_of(r ->> 'language') is not null
        and jsonb_typeof(r -> 'fileName') = 'string' and jsonb_typeof(r -> 'fileHash') = 'string' and case when jsonb_typeof(r -> 'importedAt') = 'number' then (r -> 'importedAt')::numeric between 0 and 253402300799999 and (r -> 'importedAt')::numeric = trunc((r -> 'importedAt')::numeric) else false end) is not true then
        return 'invalid';
      end if;
      if not (r ->> 'fileName' is null or octet_length(r ->> 'fileName') <= 600 or vosli.fits(r ->> 'fileName')) or vosli.units(r ->> 'fileHash') > 200 then
        return 'too_large';
      end if;
    when 'importRows' then
      f := r -> 'extracted';
      if (r - array['sourceId', 'page', 'rowIndex', 'wordId', 'extracted'] = '{}'
        and jsonb_typeof(r -> 'sourceId') = 'string' and r ->> 'sourceId' ~ id_form and jsonb_typeof(r -> 'wordId') = 'string' and r ->> 'wordId' ~ id_form
        and case when jsonb_typeof(r -> 'page') = 'number' then (r -> 'page')::numeric between 0 and 2147483647 and (r -> 'page')::numeric = trunc((r -> 'page')::numeric) else false end and case when jsonb_typeof(r -> 'rowIndex') = 'number' then (r -> 'rowIndex')::numeric between 0 and 2147483647 and (r -> 'rowIndex')::numeric = trunc((r -> 'rowIndex')::numeric) else false end
        and (f is null or (jsonb_typeof(f) = 'object' and f - array['term', 'article', 'meaning'] = '{}'
          and jsonb_typeof(f -> 'term') = 'string' and jsonb_typeof(f -> 'article') = 'string' and jsonb_typeof(f -> 'meaning') = 'string'))) is not true then
        return 'invalid';
      end if;
      if not ((f ->> 'term' is null or octet_length(f ->> 'term') <= 600 or vosli.fits(f ->> 'term')) and (f ->> 'article' is null or octet_length(f ->> 'article') <= 600 or vosli.fits(f ->> 'article')) and (f ->> 'meaning' is null or octet_length(f ->> 'meaning') <= 600 or vosli.fits(f ->> 'meaning'))) then
        return 'too_large';
      end if;
    when 'meta' then
      -- What a setting says is the app's matter: whatever it holds comes back the same.
      if (r - array['key', 'value'] = '{}' and r ? 'value'
        and r -> 'key' in ('"dailyGoal"', '"goalHistory"', '"dictionaryDismissals"')) is not true then
        return 'invalid';
      end if;
      if r ->> 'key' = 'goalHistory' and jsonb_typeof(r -> 'value') = 'array'
        and exists (select from jsonb_array_elements(r -> 'value') e where jsonb_typeof(e) = 'object' and jsonb_typeof(e -> 'at') = 'number' and not case when jsonb_typeof(e -> 'at') = 'number' then (e -> 'at')::numeric between 0 and 253402300799999 and (e -> 'at')::numeric = trunc((e -> 'at')::numeric) else false end) then
        return 'invalid';
      end if;
    else
      return 'invalid';
  end case;
  return null;
end
$$;

create function vosli.problem_of_change(c jsonb, present bigint) returns text
language plpgsql immutable parallel safe set search_path = pg_catalog, pg_temp as $$
begin
  if jsonb_typeof(c) is distinct from 'object' or jsonb_typeof(c -> 'table') is distinct from 'string' then
    return 'invalid';
  elsif c ? 'deleted' then
    return case when c - array['table', 'key', 'deleted'] = '{}' and c -> 'deleted' = 'true' and jsonb_typeof(c -> 'key') = 'string' and vosli.is_key(c ->> 'table', c ->> 'key') then null else 'invalid' end;
  elsif c - array['table', 'record'] <> '{}' then
    return 'invalid';
  end if;
  return vosli.problem_of(c ->> 'table', c -> 'record', present);
end
$$;

-- Which names and values vosli.project may hold under settings. A name nobody knows, or anything but a whole number above
-- zero, is refused, since every request reads them.
create function vosli.are_settings(settings jsonb) returns boolean
language sql immutable parallel safe set search_path = pg_catalog, pg_temp as $$
  select case when jsonb_typeof(settings) = 'object' then not exists (
    select from jsonb_each(settings) s where (s.key = any (array[
      'database_bytes', 'database_warn_bytes', 'database_full_bytes', 'account_warn_bytes', 'account_full_bytes',
      'month_bytes', 'month_warn_bytes', 'month_full_bytes', 'day_warn_bytes', 'day_full_bytes',
      'large_bytes', 'large_at_once', 'pending_bytes', 'pending_minutes', 'pending_warn_bytes', 'turned_away_warn', 'new_accounts_warn',
      'requests', 'sent', 'received', 'tight_sent', 'tight_received'])
      and jsonb_typeof(s.value) = 'number' and s.value::text ~ '^[1-9][0-9]*$'
      and s.value::text::numeric <= case when s.key in ('large_bytes', 'large_at_once', 'pending_minutes') then 2147483647 else 9007199254740991 end) is not true
  ) else false end
$$;

/* The library. Every key and every link begins with the account. */

create table vosli.libraries (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- The number the last change of this account got.
  rev bigint not null default 0 check (rev >= 0),
  daily_goal jsonb,
  daily_goal_rev bigint,
  goal_history jsonb,
  goal_history_rev bigint,
  dictionary_dismissals jsonb,
  dictionary_dismissals_rev bigint,
  -- Set by the administrator alone, as the last step against abuse: nothing more is written, reading and deleting go on.
  is_held boolean not null default false,
  -- The records of the account in bytes, without the settings, which stand in this row themselves. Kept by triggers.
  bytes bigint not null default 0,
  check ((daily_goal is null) = (daily_goal_rev is null)),
  check ((goal_history is null) = (goal_history_rev is null)),
  check ((dictionary_dismissals is null) = (dictionary_dismissals_rev is null))
);

create domain vosli.moment as bigint check (value between 0 and 253402300799999);
create domain vosli.place as integer check (value >= 0);
create domain vosli.language as text check (vosli.articles_of(value) is not null);
create domain vosli.track as text check (value in ('to_meaning', 'to_word', 'article'));

create table vosli.sources (
  user_id uuid not null references vosli.libraries on delete cascade,
  id uuid not null,
  rev bigint not null,
  language vosli.language not null,
  file_name text not null check (vosli.fits(file_name)),
  file_hash text not null check (vosli.units(file_hash) <= 200),
  imported_at vosli.moment not null,
  unique (user_id, id, language)
);

create table vosli.words (
  user_id uuid not null references vosli.libraries on delete cascade,
  id uuid not null,
  rev bigint not null,
  language vosli.language not null,
  identity_key text not null,
  identity_hash bytea not null generated always as (vosli.hash_of(identity_key)) stored,
  term text not null check (vosli.fits(term)),
  article text check (article is null or article = any (vosli.articles_of(language))),
  pos text not null check (pos in ('noun', 'verb', 'adjective', 'adverb', 'phrase', 'other')),
  plural text check (vosli.fits(plural)),
  meanings text[] not null check (cardinality(meanings) <= 1000),
  sense_tag text check (vosli.fits(sense_tag)),
  favorited_at vosli.moment,
  created_at vosli.moment not null,
  updated_at vosli.moment not null,
  unique (user_id, id, language)
);

create table vosli.collections (
  user_id uuid not null references vosli.libraries on delete cascade,
  id uuid not null,
  rev bigint not null,
  language vosli.language not null,
  kind text not null check (kind in ('pdf', 'custom')),
  name text not null check (vosli.fits(name)),
  position vosli.place not null,
  source_id uuid,
  created_at vosli.moment not null,
  primary key (user_id, id),
  unique (user_id, id, language),
  check ((kind = 'pdf') = (source_id is not null)),
  -- A source may go and come back within a request, but none may go that a collection still needs.
  foreign key (user_id, source_id, language) references vosli.sources (user_id, id, language) deferrable initially deferred
);

-- The language of the tables below is filled in here, from the word, and is part of every link.

create table vosli.collection_members (
  user_id uuid not null,
  collection_id uuid not null,
  word_id uuid not null,
  rev bigint not null,
  language vosli.language not null,
  added_at vosli.moment not null,
  primary key (user_id, collection_id, word_id),
  foreign key (user_id, collection_id, language) references vosli.collections (user_id, id, language) on delete cascade,
  foreign key (user_id, word_id, language) references vosli.words (user_id, id, language) on delete cascade
);

create table vosli.import_rows (
  user_id uuid not null,
  source_id uuid not null,
  page vosli.place not null,
  row_index vosli.place not null,
  word_id uuid not null,
  rev bigint not null,
  language vosli.language not null,
  extracted jsonb,
  primary key (user_id, source_id, page, row_index, word_id),
  foreign key (user_id, source_id, language) references vosli.sources (user_id, id, language) on delete cascade,
  foreign key (user_id, word_id, language) references vosli.words (user_id, id, language) on delete cascade
);

create table vosli.cards (
  user_id uuid not null,
  word_id uuid not null,
  track vosli.track not null,
  rev bigint not null,
  language vosli.language not null,
  stability double precision not null,
  difficulty double precision not null,
  state smallint not null check (state between 0 and 3),
  learning_step smallint not null check (learning_step between 0 and 1),
  due_at vosli.moment not null,
  last_review_at vosli.moment,
  last_review_day integer,
  scheduler_version text not null check (scheduler_version <> '' and vosli.units(scheduler_version) <= 200),
  primary key (user_id, word_id, track),
  check (track <> 'article' or cardinality(vosli.articles_of(language)) > 0),
  check (case when state = 0 then stability = 0 and difficulty = 0 and learning_step = 0 and last_review_at is null and last_review_day is null
    else stability between 0.001 and 36500 and difficulty between 1 and 10 and last_review_at is not null
      and last_review_day is not null and abs(last_review_day - last_review_at / 86400000) <= 1 end),
  foreign key (user_id, word_id, language) references vosli.words (user_id, id, language) on delete cascade
);

create table vosli.review_logs (
  user_id uuid not null,
  id uuid not null,
  word_id uuid not null,
  rev bigint not null,
  at vosli.moment not null,
  day integer check (abs(day - at / 86400000) <= 1),
  hinted boolean check (hinted),
  retry boolean check (retry),
  was_new boolean check (was_new),
  language vosli.language not null,
  mode text not null check (mode in ('scheduled', 'practice', 'reset')),
  track vosli.track not null,
  result text check (result in ('correct', 'article_wrong', 'article_missing', 'capitalization', 'transliteration', 'typo', 'other_word', 'also_valid', 'unknown_accepted', 'wrong')),
  grade text check (grade in ('again', 'hard', 'good')),
  scheduler_version text check (scheduler_version <> '' and vosli.units(scheduler_version) <= 200),
  check (track <> 'article' or cardinality(vosli.articles_of(language)) > 0),
  check ((mode = 'reset') = (result is null) and (mode <> 'reset' or (hinted is null and retry is null))),
  check (case when mode = 'scheduled' then grade is not null and day is not null and scheduler_version is not null
    else grade is null and day is null and scheduler_version is null and was_new is null end),
  foreign key (user_id, word_id, language) references vosli.words (user_id, id, language) on delete cascade
);

-- What was deleted, for devices that have been away. Never cleaned up, and without any text of the learner.
create table vosli.deletions (
  user_id uuid not null references vosli.libraries on delete cascade,
  entity text not null,
  key text not null,
  rev bigint not null,
  primary key (user_id, entity, key),
  check (vosli.is_key(entity, key))
);

/* Finding a record. Where statistics take an account or a table for next to empty, the database cannot tell finding a record
   by its key from reading all records of the account by another index. So beside its key, no index of a library table can be
   entered by the account alone. */

-- What goes with a source.
create index on vosli.collections (user_id, source_id) where source_id is not null;

-- What changed since a revision, for pull alone: only a query that says "rev > 0" may use these, and every revision is.
create index on vosli.sources (user_id, rev) where rev > 0;
create index on vosli.words (user_id, rev) where rev > 0;
create index on vosli.collections (user_id, rev) where rev > 0;
create index on vosli.collection_members (user_id, rev) where rev > 0;
create index on vosli.import_rows (user_id, rev) where rev > 0;
create index on vosli.cards (user_id, rev) where rev > 0;
create index on vosli.review_logs (user_id, rev) where rev > 0;
create index on vosli.deletions (user_id, rev) where rev > 0;

-- What goes with a word. Its id comes first, which hardly any two accounts share.
create index on vosli.collection_members (word_id, user_id);
create index on vosli.import_rows (word_id, user_id);
create index on vosli.review_logs (word_id, user_id);

-- Checked at the end of a request, so two words may exchange their names in one.
alter table vosli.words add constraint words_identity unique (identity_hash, user_id, language) deferrable initially deferred;
alter table vosli.sources add constraint sources_file unique (file_hash, user_id, language) deferrable initially deferred;

-- The keys come last on purpose: with a single record in a table every index costs the same, and the newest is taken first.
alter table vosli.sources add primary key (user_id, id);
alter table vosli.words add primary key (user_id, id);
alter table vosli.review_logs add primary key (user_id, id);

-- To the database an account is never small, also for the checks of its own links: else, where most accounts hold a single
-- record, it takes finding one word and reading all words of an account for the same.
alter table vosli.sources alter column user_id set (n_distinct = 10);
alter table vosli.words alter column user_id set (n_distinct = 10);
alter table vosli.collections alter column user_id set (n_distinct = 10);
alter table vosli.collection_members alter column user_id set (n_distinct = 10);
alter table vosli.import_rows alter column user_id set (n_distinct = 10);
alter table vosli.cards alter column user_id set (n_distinct = 10);
alter table vosli.review_logs alter column user_id set (n_distinct = 10);
alter table vosli.deletions alter column user_id set (n_distinct = 10);

/* What only the service needs. It holds nothing of what is learned beyond the parts of an unfinished transfer. */

create table vosli.usage (
  user_id uuid primary key references vosli.libraries on delete cascade,
  -- Fixed windows in UTC: how many five minutes and how many days since 1970.
  five_minutes bigint not null,
  requests bigint not null,
  day bigint not null,
  sent bigint not null,
  received bigint not null,
  -- Requests of the day, and how many of them the limits turned away. The window of five minutes alone would forget both.
  day_requests bigint not null default 0,
  turned_away bigint not null default 0
);

create table vosli.transfer_parts (
  user_id uuid not null references vosli.libraries on delete cascade,
  transfer uuid not null,
  part integer not null check (part between 0 and 999),
  changes jsonb not null,
  bytes bigint not null,
  arrived_at timestamptz not null default now(),
  primary key (user_id, transfer, part)
);

-- Sums of the whole project: no account, no address. Each request is counted in one place: with its account while that counts
-- the day, in gone_usage once it does not, and in traffic from the next look on.
create table vosli.traffic (
  day bigint primary key,
  requests bigint not null default 0,
  sent bigint not null default 0,
  received bigint not null default 0
);

-- Rows are only added, so that no request and no deletion of an account waits for another.
create table vosli.gone_usage (
  day bigint not null,
  requests bigint not null,
  sent bigint not null,
  received bigint not null
);

-- One row: what the last look at the project found, and the plan. The administrator alone writes plan and settings. A value
-- under settings takes the place of the plan's.
create table vosli.project (
  is_only boolean primary key default true check (is_only),
  checked_at timestamptz not null default '-infinity',
  bytes bigint not null default 0,
  day_received bigint not null default 0,
  month_received bigint not null default 0,
  needs_look boolean not null default false,
  plan text not null default 'free' check (plan in ('free', 'pro')),
  settings jsonb not null default '{}' check (vosli.are_settings(settings))
);
insert into vosli.project default values;

/* Who may do what: no session anything, and the owner of the functions only what belongs to the account of the session. */

-- The account of the session, or null if it may not synchronize. Never taken from a request. A token of an MCP client
-- carries the learner's own role and is told by its client_id.
create function vosli.account() returns uuid
language sql stable parallel safe set search_path = pg_catalog, pg_temp as $$
  select case when claims ->> 'role' = 'authenticated' and claims ->> 'client_id' is null and (claims ->> 'is_anonymous') is distinct from 'true'
    then (claims ->> 'sub')::uuid end
  from (select nullif(current_setting('request.jwt.claims', true), '')::jsonb as claims) session
$$;

do $$
declare
  name text;
begin
  foreach name in array array['libraries', 'sources', 'words', 'collections', 'collection_members', 'import_rows', 'cards', 'review_logs', 'deletions', 'usage', 'transfer_parts'] loop
    execute format('alter table vosli.%I enable row level security', name);
    execute format('create policy own on vosli.%I to vosli_sync using (user_id = (select vosli.account())) with check (user_id = (select vosli.account()))', name);
  end loop;
  foreach name in array array['traffic', 'gone_usage', 'project'] loop
    execute format('alter table vosli.%I enable row level security', name);
    execute format('create policy nobody on vosli.%I using (false) with check (false)', name);
  end loop;
end
$$;

-- A library is opened by open_library alone and goes with its account, and a deletion is never taken back.
grant select, insert, update, delete on vosli.sources, vosli.words, vosli.collections, vosli.collection_members, vosli.import_rows, vosli.cards, vosli.review_logs to vosli_sync;
grant select, insert, update on vosli.deletions, vosli.usage to vosli_sync;
grant select, insert, delete on vosli.transfer_parts to vosli_sync;
grant select on vosli.libraries to vosli_sync;
grant update (rev, daily_goal, daily_goal_rev, goal_history, goal_history_rev, dictionary_dismissals, dictionary_dismissals_rev, bytes) on vosli.libraries to vosli_sync;
-- vosli.enter hands over a day that ended. It may add and never read.
grant insert on vosli.gone_usage to vosli_sync;
create policy hands_over on vosli.gone_usage for insert to vosli_sync with check (true);

/* The limits. docs/synchronization.md, "The plan" and "What one account may keep". Nothing counts words or answers. */

-- What the plan includes (database_bytes, month_bytes) and what Vosli makes of it. Free: 500 MB of database, 5 GB of traffic
-- a month. Pro: 250 GB of traffic, and 8 GB of disk, which also holds the log of the database, so the brake comes earlier.
create function vosli.plan(
  out database_bytes bigint, out database_warn_bytes bigint, out database_full_bytes bigint,
  out account_warn_bytes bigint, out account_full_bytes bigint,
  out month_bytes bigint, out month_warn_bytes bigint, out month_full_bytes bigint, out day_warn_bytes bigint, out day_full_bytes bigint,
  out answer_overhead integer, out large_bytes integer, out large_at_once integer,
  out pending_bytes bigint, out pending_minutes integer, out pending_warn_bytes bigint, out turned_away_warn bigint, out new_accounts_warn bigint)
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select
    coalesce((s ->> 'database_bytes')::bigint,      case plan when 'free' then 500000000  else 8000000000 end),
    coalesce((s ->> 'database_warn_bytes')::bigint, case plan when 'free' then 350000000  else 5600000000 end),
    coalesce((s ->> 'database_full_bytes')::bigint, case plan when 'free' then 450000000  else 6400000000 end),
    coalesce((s ->> 'account_warn_bytes')::bigint,  case plan when 'free' then 100000000  else 400000000 end),
    coalesce((s ->> 'account_full_bytes')::bigint,  case plan when 'free' then 150000000  else 500000000 end),
    coalesce((s ->> 'month_bytes')::bigint,         case plan when 'free' then 5000000000 else 250000000000 end),
    coalesce((s ->> 'month_warn_bytes')::bigint,    case plan when 'free' then 3500000000 else 175000000000 end),
    coalesce((s ->> 'month_full_bytes')::bigint,    case plan when 'free' then 4500000000 else 225000000000 end),
    coalesce((s ->> 'day_warn_bytes')::bigint,      case plan when 'free' then 500000000  else 10000000000 end),
    coalesce((s ->> 'day_full_bytes')::bigint,      case plan when 'free' then 1000000000 else 20000000000 end),
    1000,
    coalesce((s ->> 'large_bytes')::integer, 200000),
    coalesce((s ->> 'large_at_once')::integer, 3),
    coalesce((s ->> 'pending_bytes')::bigint, 36000000),
    coalesce((s ->> 'pending_minutes')::integer, 60),
    coalesce((s ->> 'pending_warn_bytes')::bigint,  case plan when 'free' then 100000000  else 500000000 end),
    coalesce((s ->> 'turned_away_warn')::bigint, 100),
    coalesce((s ->> 'new_accounts_warn')::bigint, 200)
  from (select plan, settings from vosli.project) p (plan, s)
$$;

-- What one account may do. It must be able to fetch all it may keep within a day, or a new device could never finish, and on
-- the wire a library is somewhat larger than what is counted here: so received and tight_received follow account_full_bytes.
-- The rest is the same for both plans. What has no name under settings is part of how the app sends, or of what the smallest
-- server can do in the time of a request.
create function vosli.limits(
  out requests bigint, out sent bigint, out received bigint, out wait_ms integer,
  out request_bytes integer, out setting_bytes integer, out transfer_bytes bigint, out page_records integer, out page_bytes integer,
  out tight_sent bigint, out tight_received bigint)
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select
    coalesce((s ->> 'requests')::bigint, 300),
    coalesce((s ->> 'sent')::bigint, 300000000),
    coalesce((s ->> 'received')::bigint,       case plan when 'free' then 500000000 else 1000000000 end),
    2000, 4000000, 1000000, 12000000, 2000, 4000000,
    coalesce((s ->> 'tight_sent')::bigint, 20000000),
    coalesce((s ->> 'tight_received')::bigint, case plan when 'free' then 200000000 else 650000000 end)
  from (select plan, settings from vosli.project) p (plan, s)
$$;

/* What an account keeps */

-- One line for each table: what a record takes with its share of the indexes, worked out from its content alone, so that
-- taking it away gives back exactly what adding it cost. The fixed part was measured on the disk.
create temporary table sizes (name text, size text);
insert into sizes values
    ('sources', $size$360 + octet_length(r.file_name) + 2 * octet_length(r.file_hash)$size$),
    ('words', $size$575 + octet_length(r.identity_key) + octet_length(r.term) + coalesce(octet_length(r.plural), 0) + coalesce(octet_length(r.sense_tag), 0) + octet_length(array_to_string(r.meanings, '')) + 8 * cardinality(r.meanings)$size$),
    ('collections', $size$360 + octet_length(r.name)$size$),
    ('collection_members', $size$310$size$),
    ('import_rows', $size$330 + coalesce(octet_length(r.extracted::text), 0)$size$),
    ('cards', $size$285 + octet_length(r.scheduler_version)$size$),
    ('review_logs', $size$270 + coalesce(octet_length(r.scheduler_version), 0)$size$),
    ('deletions', $size$240 + 2 * octet_length(r.entity) + 2 * octet_length(r.key)$size$);

-- vosli.write adds up what its many statements change and writes it once; whatever else writes counts at once.
do $do$
declare
  item record;
begin
  for item in select * from sizes loop
    -- As the owner of the tables: deleting an account may come from a role that has no rights here.
    execute format($sql$
      create function vosli.count_%1$s() returns trigger
      language plpgsql volatile security definer set search_path = pg_catalog, pg_temp as $body$
      declare
        together constant text := nullif(current_setting('vosli.grown', true), '');
        grown bigint := 0;
      begin
        if together is not null then
          if tg_op <> 'DELETE' then
            grown := (select coalesce(sum(%2$s), 0) from added r);
          end if;
          if tg_op <> 'INSERT' then
            grown := grown - (select coalesce(sum(%2$s), 0) from gone r);
          end if;
          if grown <> 0 then
            perform set_config('vosli.grown', (together::bigint + grown)::text, true);
          end if;
          return null;
        end if;
        if tg_op <> 'DELETE' then
          update vosli.libraries l set bytes = l.bytes + a.bytes from (select r.user_id, sum(%2$s) as bytes from added r group by 1) a where l.user_id = a.user_id;
        end if;
        if tg_op <> 'INSERT' then
          update vosli.libraries l set bytes = l.bytes - a.bytes from (select r.user_id, sum(%2$s) as bytes from gone r group by 1) a where l.user_id = a.user_id;
        end if;
        return null;
      end
      $body$;
      create trigger adds after insert on vosli.%1$s referencing new table as added for each statement execute function vosli.count_%1$s();
      create trigger changes after update on vosli.%1$s referencing new table as added old table as gone for each statement execute function vosli.count_%1$s();
      create trigger removes after delete on vosli.%1$s referencing old table as gone for each statement execute function vosli.count_%1$s();
    $sql$, item.name, item.size);
  end loop;
  -- The same by reading everything, to compare with what was kept and to set it right.
  execute format($sql$
    create function vosli.measure_accounts() returns table (user_id uuid, bytes bigint)
    language sql stable set search_path = pg_catalog, pg_temp as $body$
      select l.user_id, coalesce(sum(t.bytes), 0)::bigint from vosli.libraries l left join (%s) t on t.user_id = l.user_id group by 1
    $body$
  $sql$, (select string_agg(format('select r.user_id, %s as bytes from vosli.%I r', size, name), ' union all ') from sizes));
end
$do$;
drop table sizes;

-- With the settings of the learner, each of which may have a megabyte.
create function vosli.bytes_of(account uuid) returns bigint
language sql stable set search_path = pg_catalog, pg_temp as $$
  select bytes + 200 + coalesce(pg_column_size(daily_goal), 0) + coalesce(pg_column_size(goal_history), 0) + coalesce(pg_column_size(dictionary_dismissals), 0)
  from vosli.libraries where user_id = account
$$;

-- For the administrator: accounts that keep at least so many bytes, and which share of the limit that is.
create function vosli.large_accounts(least_bytes bigint default (vosli.plan()).account_warn_bytes) returns table (user_id uuid, bytes bigint, share numeric)
language sql stable set search_path = pg_catalog, pg_temp as $$
  select l.user_id, b, round(b::numeric / p.account_full_bytes, 3) from vosli.plan() p, vosli.libraries l cross join lateral vosli.bytes_of(l.user_id) b
    where b >= least_bytes order by 2 desc
$$;

/* Watching the whole project. docs/synchronization.md, "The whole project". */

create function vosli.present() returns bigint
language sql volatile set search_path = pg_catalog, pg_temp
return floor(extract(epoch from clock_timestamp()) * 1000)::bigint;

-- The traffic of all together.
create function vosli.days() returns table (day bigint, requests bigint, sent bigint, received bigint)
language sql stable set search_path = pg_catalog, pg_temp as $$
  select d, sum(r)::bigint, sum(s)::bigint, sum(e)::bigint from (
    select t.day, t.requests, t.sent, t.received from vosli.traffic t
    union all select u.day, u.day_requests, u.sent, u.received from vosli.usage u
    union all select g.day, g.requests, g.sent, g.received from vosli.gone_usage g
  ) counted (d, r, s, e) group by d
$$;

-- For the administrator: how full the database is, against what the plan includes.
create function vosli.capacity() returns table (bytes bigint, share numeric, is_warning boolean, is_full boolean)
language sql stable set search_path = pg_catalog, pg_temp as $$
  select b, round(b::numeric / p.database_bytes, 3), b >= p.database_warn_bytes, b >= p.database_full_bytes from (select pg_database_size(current_database())) d (b), vosli.plan() p
$$;

-- What a person should look at now, with numbers and no words. Empty means all is well. Every line comes from vosli.plan(),
-- and an account is named by what it keeps.
create function vosli.alerts() returns table (about text, value bigint, line bigint, account uuid)
language plpgsql stable set search_path = pg_catalog, pg_temp as $$
declare
  plan constant record := vosli.plan();
  today constant bigint := vosli.present() / 86400000;
begin
  return query
    select 'database is filling up', b, plan.database_warn_bytes, null::uuid from (select pg_database_size(current_database())) d (b) where b >= plan.database_warn_bytes
    union all
    select 'traffic of the month runs short', s, plan.month_warn_bytes, null from (select sum(received + requests * plan.answer_overhead)::bigint from vosli.days() where day > today - 30) t (s) where s >= plan.month_warn_bytes
    union all
    select 'traffic of a day runs short', received + requests * plan.answer_overhead, plan.day_warn_bytes, null from vosli.days() where day >= today - 1 and received + requests * plan.answer_overhead >= plan.day_warn_bytes
    union all
    select 'account keeps a lot', a.bytes, plan.account_warn_bytes, a.user_id from vosli.large_accounts() a
    union all
    select 'account is turned away again and again', turned_away, plan.turned_away_warn, user_id from vosli.usage where day >= today - 1 and turned_away >= plan.turned_away_warn
    union all
    select 'unfinished transfers pile up', s, plan.pending_warn_bytes, null from (select sum(p.bytes)::bigint from vosli.transfer_parts p) p (s) where s >= plan.pending_warn_bytes
    union all
    select 'many new accounts in a day', n, plan.new_accounts_warn, null from (select count(*) from auth.users where created_at > now() - interval '1 day') u (n) where n >= plan.new_accounts_warn;
end
$$;

-- Looks at the project at most twice a minute, by whichever request comes first; everyone else reads what it found. So no
-- request waits for another, and no row is written by all. Whatever goes wrong here never stops a request.
create function vosli.watch(out is_full boolean, out is_spent boolean, out is_filling boolean, out is_crowded boolean, out needs_look boolean)
language plpgsql volatile security definer set search_path = pg_catalog, pg_temp as $$
declare
  plan constant record := vosli.plan();
  today constant bigint := vosli.present() / 86400000;
  known vosli.project;
begin
  select * into known from vosli.project;
  -- A GET request may only read, and gets what was found last.
  if known.checked_at < clock_timestamp() - interval '30 seconds' and current_setting('transaction_read_only') = 'off' and pg_try_advisory_xact_lock(hashtextextended('vosli watch', 0)) then
    begin
      -- A transfer that was broken off is sent anew under another id, so its parts are of no use to anyone.
      delete from vosli.transfer_parts where ctid in (select ctid from vosli.transfer_parts where arrived_at < now() - make_interval(mins => plan.pending_minutes) for update skip locked);
      -- What no account counts any longer moves into the sum of its day, once.
      with gone as (delete from vosli.gone_usage where day <= today returning *)
        insert into vosli.traffic as t (day, requests, sent, received)
          select day, sum(requests), sum(sent), sum(received) from gone group by day
          on conflict (day) do update set requests = t.requests + excluded.requests, sent = t.sent + excluded.sent, received = t.received + excluded.received;
      delete from vosli.traffic where day < today - 400;
      update vosli.project set
        checked_at = clock_timestamp(),
        bytes = pg_database_size(current_database()),
        day_received = coalesce((select received + requests * plan.answer_overhead from vosli.days() where day = today), 0),
        month_received = coalesce((select sum(received + requests * plan.answer_overhead) from vosli.days() where day > today - 30), 0),
        needs_look = exists (select from vosli.alerts())
        -- The connections of the API refuse an update that names no row (safeupdate).
        where is_only
        returning * into known;
    exception when query_canceled or others then
      raise warning 'vosli watch failed: %', sqlstate;
    end;
  end if;
  -- Before all is used, since what is on its way still arrives.
  is_full := known.bytes >= plan.database_full_bytes;
  is_spent := known.day_received >= plan.day_full_bytes or known.month_received >= plan.month_full_bytes;
  -- Where vosli.alerts() calls for a person, each account gets less until one has looked.
  is_filling := known.bytes >= plan.database_warn_bytes;
  is_crowded := known.day_received >= plan.day_warn_bytes or known.month_received >= plan.month_warn_bytes;
  needs_look := known.needs_look;
end
$$;

-- For a watcher from outside without any key of the administrator: one bit, and nothing about anyone. It says when to look,
-- vosli.alerts() says at what.
create function public.health() returns json
language sql volatile security definer set search_path = pg_catalog, pg_temp as $$
  select json_build_object('status', case when needs_look then 'look' else 'ok' end) from vosli.watch()
$$;

/* Letting a request in */

-- An answer and its HTTP status. `after` is in milliseconds.
create function vosli.answer(http integer, body jsonb, after bigint default null) returns json
language plpgsql volatile set search_path = pg_catalog, pg_temp as $$
begin
  perform set_config('response.status', http::text, true);
  if after is not null then
    perform set_config('response.headers', format('[{"Retry-After": "%s"}]', ceil(after / 1000.0)), true);
    body := body || jsonb_build_object('after', after);
  end if;
  return body::json;
end
$$;

-- Makes the library of an account whose address is confirmed. False if there is no such account any more: a session
-- outlives its account for a while. Owned by postgres, since nobody else may read the accounts.
create function vosli.open_library(account uuid) returns boolean
language plpgsql volatile security definer set search_path = pg_catalog, pg_temp as $$
begin
  insert into vosli.libraries (user_id)
    select id from auth.users where id = account and email_confirmed_at is not null
    on conflict do nothing;
  return found;
end
$$;

-- One of a few places for large requests. Each works for seconds, and ten of them would hold every connection of the API, so
-- that the small ones of everybody else waited until they failed.
create function vosli.take_place() returns boolean
language plpgsql volatile set search_path = pg_catalog, pg_temp as $$
begin
  for place in 1..(vosli.plan()).large_at_once loop
    if pg_try_advisory_xact_lock(hashtextextended('vosli large ' || place, 0)) then
      return true;
    end if;
  end loop;
  return false;
end
$$;

-- Every way into the cloud begins here, MCP later too: one request of an account at a time, and one counter for all.
-- Returns why the request cannot be served, or null. The count is written before any work, so a refused request counts. One
-- without a place counts as a request, but not its bytes: it comes again, and nothing was done with them. While the project
-- runs short, the tight limits hold.
--
-- A large request plans anew. The connections of the Data API stay open and keep how they found a record, also from when the
-- tables were next to empty and any way was as good as another.
create function vosli.enter(account uuid, bytes bigint) returns json
language plpgsql volatile set search_path = pg_catalog, pg_temp as $$
declare
  most constant record := vosli.limits();
  work constant bigint := hashtextextended('vosli work ' || account, 0);
  line constant bigint := hashtextextended('vosli line ' || account, 0);
  is_mine boolean;
  has_place boolean := true;
  present bigint;
  after bigint;
  used vosli.usage;
  project record;
begin
  if account is null then
    return vosli.answer(403, '{"status": "signed_out"}');
  end if;

  -- One works and one waits. The place in the line belongs to the connection, not to the transaction, so it is free
  -- again as soon as the waiting ends, and has to be given up whatever ends it.
  is_mine := pg_try_advisory_xact_lock(work);
  if not is_mine and pg_try_advisory_lock(line) then
    begin
      perform set_config('lock_timeout', most.wait_ms::text, true);
      perform pg_advisory_xact_lock(work);
      perform set_config('lock_timeout', '0', true);
      is_mine := true;
    exception when lock_not_available or query_canceled or others then
      null;
    end;
    perform pg_advisory_unlock(line);
  end if;
  if not is_mine then
    return vosli.answer(503, '{"status": "wait", "reason": "busy"}', most.wait_ms);
  end if;

  if not exists (select from vosli.libraries where user_id = account) and not vosli.open_library(account) then
    return vosli.answer(404, '{"status": "no_account"}');
  end if;

  if bytes > (vosli.plan()).large_bytes then
    has_place := vosli.take_place();
  end if;
  present := vosli.present();
  -- The row is about to count another day. What it holds of an earlier one goes to the sum of the project first.
  insert into vosli.gone_usage (day, requests, sent, received)
    select u.day, u.day_requests, u.sent, u.received from vosli.usage u where u.user_id = account and u.day < present / 86400000;
  insert into vosli.usage as u (user_id, five_minutes, requests, day, day_requests, sent, received)
    values (account, present / 300000, 1, present / 86400000, 1, case when has_place then bytes else 0 end, 0)
    on conflict (user_id) do update set
      requests = case when u.five_minutes = excluded.five_minutes then u.requests else 0 end + 1,
      five_minutes = excluded.five_minutes,
      day_requests = case when u.day = excluded.day then u.day_requests else 0 end + 1,
      turned_away = case when u.day = excluded.day then u.turned_away else 0 end,
      sent = case when u.day = excluded.day then u.sent else 0 end + excluded.sent,
      received = case when u.day = excluded.day then u.received else 0 end,
      day = excluded.day
    returning * into used;
  select * into project from vosli.watch();
  if used.sent > (case when project.is_filling then most.tight_sent else most.sent end)
    or used.received > (case when project.is_crowded then most.tight_received else most.received end) then
    after := (used.day + 1) * 86400000 - present;
  elsif used.requests > most.requests then
    after := (used.five_minutes + 1) * 300000 - present;
  end if;
  if after is not null then
    update vosli.usage set turned_away = turned_away + 1 where user_id = account;
    return vosli.answer(429, '{"status": "wait", "reason": "usage"}', after);
  end if;
  if project.is_spent then
    return vosli.answer(503, '{"status": "wait", "reason": "busy"}', 3600000);
  end if;
  if not has_place then
    return vosli.answer(503, '{"status": "wait", "reason": "busy"}');
  end if;
  if bytes > 20000 then
    discard plans;
  end if;
  return null;
end
$$;

/* Pull */

-- One page of what has a higher revision, in order, as JSON without spaces.
create function vosli.read_page(account uuid, after bigint) returns text
language plpgsql volatile set search_path = pg_catalog, pg_temp as $$
declare
  most constant record := vosli.limits();
  latest bigint;
  revs bigint[];
  upto bigint;
  found text;
  taken integer;
begin
  select rev into latest from vosli.libraries where user_id = account;
  -- Which revisions the page can hold, before any record is read.
  select array_agg(rev order by rev) into revs from (
    select rev from (
      (select rev from vosli.sources where user_id = account and rev > 0 and rev > after order by rev limit most.page_records + 1)
      union all (select rev from vosli.words where user_id = account and rev > 0 and rev > after order by rev limit most.page_records + 1)
      union all (select rev from vosli.collections where user_id = account and rev > 0 and rev > after order by rev limit most.page_records + 1)
      union all (select rev from vosli.collection_members where user_id = account and rev > 0 and rev > after order by rev limit most.page_records + 1)
      union all (select rev from vosli.import_rows where user_id = account and rev > 0 and rev > after order by rev limit most.page_records + 1)
      union all (select rev from vosli.cards where user_id = account and rev > 0 and rev > after order by rev limit most.page_records + 1)
      union all (select rev from vosli.review_logs where user_id = account and rev > 0 and rev > after order by rev limit most.page_records + 1)
      union all (select rev from vosli.deletions where user_id = account and rev > 0 and rev > after order by rev limit most.page_records + 1)
      union all (select unnest(array[daily_goal_rev, goal_history_rev, dictionary_dismissals_rev]) from vosli.libraries where user_id = account)
    ) all_revs (rev) where rev > after order by rev limit most.page_records + 1
  ) first;
  upto := revs[least(cardinality(revs), most.page_records)];

  -- An absent mark is absent again, and every other empty field is null.
  select string_agg(line, ',' order by rev), count(*) into found, taken from (
    select rev, line, row_number() over (order by rev) as place, sum(octet_length(line) + 1) over (order by rev) as bytes from (
      select rev, format('{"table":"%s","record":%s,"rev":%s}', entity, record, rev) as line from (
        select rev, 'sources' as entity, row_to_json((select r from (select id, language, file_name as "fileName", file_hash as "fileHash", imported_at as "importedAt") r))::text as record
          from vosli.sources where user_id = account and rev > 0 and rev > after and rev <= upto
        union all select rev, 'words', row_to_json((select r from (select id, language, identity_key as "identityKey", term, article, pos, plural, meanings, sense_tag as "senseTag", favorited_at as "favoritedAt", created_at as "createdAt", updated_at as "updatedAt") r))::text
          from vosli.words where user_id = account and rev > 0 and rev > after and rev <= upto
        union all select rev, 'collections', row_to_json((select r from (select id, language, kind, name, position, source_id as "sourceId", created_at as "createdAt") r))::text
          from vosli.collections where user_id = account and rev > 0 and rev > after and rev <= upto
        union all select rev, 'collectionMembers', row_to_json((select r from (select collection_id as "collectionId", word_id as "wordId", added_at as "addedAt") r))::text
          from vosli.collection_members where user_id = account and rev > 0 and rev > after and rev <= upto
        union all select rev, 'importRows', json_strip_nulls(row_to_json((select r from (select source_id as "sourceId", page, row_index as "rowIndex", word_id as "wordId", extracted) r)))::text
          from vosli.import_rows where user_id = account and rev > 0 and rev > after and rev <= upto
        union all select rev, 'cards', row_to_json((select r from (select word_id as "wordId", track, (select f from (select stability, difficulty, state, learning_step as "learningStep", due_at as "dueAt", last_review_at as "lastReviewAt", last_review_day as "lastReviewDay") f) as fsrs, scheduler_version as "schedulerVersion") r))::text
          from vosli.cards where user_id = account and rev > 0 and rev > after and rev <= upto
        union all select rev, 'reviewLogs', json_strip_nulls(row_to_json((select r from (select id, mode, word_id as "wordId", track, at, day, result, grade, hinted, retry, was_new as "wasNew", scheduler_version as "schedulerVersion") r)))::text
          from vosli.review_logs where user_id = account and rev > 0 and rev > after and rev <= upto
        union all select s.rev, 'meta', row_to_json((select r from (select s.key, s.value) r))::text
          from vosli.libraries l cross join lateral (values ('dailyGoal', l.daily_goal, l.daily_goal_rev), ('goalHistory', l.goal_history, l.goal_history_rev), ('dictionaryDismissals', l.dictionary_dismissals, l.dictionary_dismissals_rev)) s (key, value, rev)
          where l.user_id = account and s.rev > after and s.rev <= upto
      ) records
      union all select rev, format('{"table":"%s","key":"%s","deleted":true,"rev":%s}', entity, key, rev)
        from vosli.deletions where user_id = account and rev > 0 and rev > after and rev <= upto
    ) lines
  ) counted where place = 1 or bytes <= most.page_bytes;

  return format('{"status":"ok","rows":[%s],"rev":%s,"more":%s,"now":%s}', found, latest, (coalesce(taken, 0) < coalesce(cardinality(revs), 0))::text, vosli.present());
end
$$;

-- The body is taken as bytes, so that it is counted as it arrives and a misshapen one is refused here and counted too.
create function public.pull(bytea) returns json
language plpgsql volatile security definer set search_path = pg_catalog, pg_temp set statement_timeout = '25s' as $$
declare
  account constant uuid := vosli.account();
  gate json := vosli.enter(account, octet_length($1));
  request jsonb;
  page text;
begin
  if gate is not null then
    return gate;
  end if;
  begin
    if octet_length($1) <= 1000 then
      request := convert_from($1, 'UTF8')::jsonb;
    end if;
  exception when data_exception then
    null;
  end;
  if (jsonb_typeof(request) = 'object' and jsonb_typeof(request -> 'format') = 'number') is not true then
    return vosli.answer(422, '{"status": "refused", "code": "invalid"}');
  end if;
  if request -> 'format' <> '1' then
    return vosli.answer(400, '{"status": "format"}');
  end if;
  if (request - array['format', 'after'] = '{}' and vosli.is_whole(request -> 'after', 0, 9007199254740991)) is not true then
    return vosli.answer(422, '{"status": "refused", "code": "invalid"}');
  end if;
  begin
    page := vosli.read_page(account, (request ->> 'after')::bigint);
    update vosli.usage set received = received + octet_length(page) where user_id = account;
    return page::json;
  exception when query_canceled or others then
    raise warning 'vosli pull failed: %', sqlstate;
    return vosli.answer(503, '{"status": "wait", "reason": "busy"}');
  end;
end
$$;

/* Push */

-- Stops a push with a code, and names the record if one can be named.
create function vosli.refuse(code text, entity text default null, key text default null) returns void
language plpgsql volatile set search_path = pg_catalog, pg_temp as $$
begin
  raise exception using errcode = 'VS001', message = code,
    detail = case when key is null then '{}' else jsonb_build_object('record', jsonb_build_object('table', entity, 'key', key))::text end;
end
$$;

-- The records of a request, of one table or of all, with their place among them. The ids are columns of their own, and
-- the function is one that is not inlined, for a reason: Row Level Security lets no value that is still to be read from
-- JSON near an index, and each record would search the whole library.
create function vosli.records_of(changes jsonb, only_entity text, out entity text, out r jsonb, out place bigint, out id uuid, out word_id uuid, out collection_id uuid, out source_id uuid) returns setof record
language sql immutable parallel safe rows 1000 set search_path = pg_catalog, pg_temp as $$
  select c ->> 'table', c -> 'record', place, (c -> 'record' ->> 'id')::uuid, (c -> 'record' ->> 'wordId')::uuid, (c -> 'record' ->> 'collectionId')::uuid, (c -> 'record' ->> 'sourceId')::uuid from (
    select c, row_number() over (order by at) as place from jsonb_array_elements(changes) with ordinality e (c, at) where not c ? 'deleted'
  ) records where only_entity is null or c ->> 'table' = only_entity
$$;

-- The deletions of one table in a request, with their keys taken apart in the same way.
create function vosli.deletions_of(changes jsonb, entity text, out key text, out id uuid, out word_id uuid, out track text, out page integer, out row_index integer) returns setof record
language sql immutable parallel safe rows 1000 set search_path = pg_catalog, pg_temp as $$
  select c ->> 'key', case when entity <> 'meta' then k[1]::uuid end,
    case entity when 'cards' then k[1]::uuid when 'collectionMembers' then k[2]::uuid when 'importRows' then k[4]::uuid end,
    case entity when 'cards' then k[2] end, case entity when 'importRows' then k[2]::integer end, case entity when 'importRows' then k[3]::integer end
  from jsonb_array_elements(changes) c cross join lateral (select string_to_array(c ->> 'key', '/')) parts (k) where c ? 'deleted' and c ->> 'table' = entity
$$;

-- Whether a request only takes away: every change is a deletion, of something that is there or was deleted before. A
-- deletion of anything else would leave a note that takes room itself. What is malformed is left for vosli.write to refuse.
-- Each record is asked for by its key, as in vosli.write_changes.
create function vosli.only_takes_away(account uuid, changes jsonb) returns boolean
language plpgsql stable set search_path = pg_catalog, pg_temp set enable_seqscan = off set enable_bitmapscan = off as $$
declare
  present constant bigint := vosli.present();
begin
  if exists (select from jsonb_array_elements(changes) c where vosli.problem_of_change(c, present) is not null) then
    return true;
  end if;
  if exists (select from jsonb_array_elements(changes) c where not c ? 'deleted') then
    return false;
  end if;
  return not exists (
    select from (select distinct c ->> 'table' as entity from jsonb_array_elements(changes) c) named
      cross join lateral vosli.deletions_of(changes, named.entity) d
      where named.entity <> 'meta'
        and (select true from vosli.deletions t where t.user_id = account and t.entity = named.entity and t.key = d.key) is null
        and case named.entity
          when 'words' then (select true from vosli.words t where t.user_id = account and t.id = d.id)
          when 'collections' then (select true from vosli.collections t where t.user_id = account and t.id = d.id)
          when 'sources' then (select true from vosli.sources t where t.user_id = account and t.id = d.id)
          when 'collectionMembers' then (select true from vosli.collection_members t where t.user_id = account and t.collection_id = d.id and t.word_id = d.word_id)
          when 'importRows' then (select true from vosli.import_rows t where t.user_id = account and t.source_id = d.id and t.page = d.page and t.row_index = d.row_index and t.word_id = d.word_id)
          when 'cards' then (select true from vosli.cards t where t.user_id = account and t.word_id = d.word_id and t.track = d.track)
          when 'reviewLogs' then (select true from vosli.review_logs t where t.user_id = account and t.id = d.id) end is null);
end
$$;

-- Writes a request whole or raises. Each change gets a revision of its own, deletions first. Returns the last one.
--
-- Its time depends on the size of a request alone: each record asks for what it points at by key, in a form that leaves the
-- database no other way. Joined with the library, a large request passed its 25 seconds.
create function vosli.write_changes(account uuid, changes jsonb, before bigint) returns bigint
language plpgsql volatile set search_path = pg_catalog, pg_temp
  set enable_seqscan = off set enable_bitmapscan = off as $$
declare
  bad record;
  item record;
  gone text[];
  latest bigint := before + jsonb_array_length(changes);
  first_record bigint;
  present constant bigint := vosli.present();
begin
  select vosli.problem_of_change(c, present) as problem, c ->> 'table' as entity, coalesce(c ->> 'key', vosli.key_of(c ->> 'table', c -> 'record')) as key
    into bad from jsonb_array_elements(changes) with ordinality e (c, place)
    where vosli.problem_of_change(c, present) is not null order by place limit 1;
  if found then
    perform vosli.refuse(bad.problem, bad.entity, bad.key);
  end if;

  -- Deletions. What hangs on a word, a collection or a source goes with it and needs no record of its own.
  select array_agg(distinct c ->> 'table'), before + count(*) into gone, first_record from jsonb_array_elements(changes) c where c ? 'deleted';
  if gone is not null then
    insert into vosli.deletions (user_id, entity, key, rev)
      select account, c ->> 'table', c ->> 'key', before + row_number() over (order by place)
      from jsonb_array_elements(changes) with ordinality e (c, place) where c ? 'deleted'
      on conflict (user_id, entity, key) do update set rev = excluded.rev;
    if 'words' = any (gone) then
      for item in select * from vosli.deletions_of(changes, 'words') loop
        delete from vosli.words t where t.user_id = account and t.id = item.id;
      end loop;
    end if;
    if 'collections' = any (gone) then
      for item in select * from vosli.deletions_of(changes, 'collections') loop
        delete from vosli.collections t where t.user_id = account and t.id = item.id;
      end loop;
    end if;
    if 'sources' = any (gone) then
      for item in select * from vosli.deletions_of(changes, 'sources') loop
        delete from vosli.sources t where t.user_id = account and t.id = item.id;
      end loop;
    end if;
    if 'collectionMembers' = any (gone) then
      for item in select * from vosli.deletions_of(changes, 'collectionMembers') loop
        delete from vosli.collection_members t where t.user_id = account and t.collection_id = item.id and t.word_id = item.word_id;
      end loop;
    end if;
    if 'importRows' = any (gone) then
      for item in select * from vosli.deletions_of(changes, 'importRows') loop
        delete from vosli.import_rows t where t.user_id = account and t.source_id = item.id and t.page = item.page and t.row_index = item.row_index and t.word_id = item.word_id;
      end loop;
    end if;
    if 'cards' = any (gone) then
      for item in select * from vosli.deletions_of(changes, 'cards') loop
        delete from vosli.cards t where t.user_id = account and t.word_id = item.word_id and t.track = item.track;
      end loop;
    end if;
    if 'reviewLogs' = any (gone) then
      for item in select * from vosli.deletions_of(changes, 'reviewLogs') loop
        delete from vosli.review_logs t where t.user_id = account and t.id = item.id;
      end loop;
    end if;
    if 'meta' = any (gone) then
      update vosli.libraries l set
        daily_goal = case when 'dailyGoal' = any (d.keys) then null else daily_goal end,
        daily_goal_rev = case when 'dailyGoal' = any (d.keys) then null else daily_goal_rev end,
        goal_history = case when 'goalHistory' = any (d.keys) then null else goal_history end,
        goal_history_rev = case when 'goalHistory' = any (d.keys) then null else goal_history_rev end,
        dictionary_dismissals = case when 'dictionaryDismissals' = any (d.keys) then null else dictionary_dismissals end,
        dictionary_dismissals_rev = case when 'dictionaryDismissals' = any (d.keys) then null else dictionary_dismissals_rev end
        from (select array_agg(key) as keys from vosli.deletions_of(changes, 'meta')) d
        where l.user_id = account;
    end if;
  end if;

  -- A word, a collection and a source stay in their language.
  select e.entity, e.id::text as key into bad from vosli.records_of(changes, null) e
    where e.r ->> 'language' <> case e.entity
      when 'sources' then (select s.language from vosli.sources s where s.user_id = account and s.id = e.id)
      when 'words' then (select w.language from vosli.words w where w.user_id = account and w.id = e.id)
      when 'collections' then (select l.language from vosli.collections l where l.user_id = account and l.id = e.id) end limit 1;
  if found then
    perform vosli.refuse('invalid', bad.entity, bad.key);
  end if;

  insert into vosli.sources as t (user_id, id, rev, language, file_name, file_hash, imported_at)
    select account, id, first_record + place, r ->> 'language', r ->> 'fileName', r ->> 'fileHash', (r ->> 'importedAt')::bigint
    from vosli.records_of(changes, 'sources')
    on conflict (user_id, id) do update set rev = excluded.rev, file_name = excluded.file_name, file_hash = excluded.file_hash, imported_at = excluded.imported_at;

  insert into vosli.words as t (user_id, id, rev, language, identity_key, term, article, pos, plural, meanings, sense_tag, favorited_at, created_at, updated_at)
    select account, id, first_record + place, r ->> 'language', r ->> 'identityKey', r ->> 'term', r ->> 'article', r ->> 'pos', r ->> 'plural',
      array(select jsonb_array_elements_text(r -> 'meanings')), r ->> 'senseTag', (r ->> 'favoritedAt')::bigint, (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint
    from vosli.records_of(changes, 'words')
    on conflict (user_id, id) do update set rev = excluded.rev, identity_key = excluded.identity_key, term = excluded.term, article = excluded.article, pos = excluded.pos,
      plural = excluded.plural, meanings = excluded.meanings, sense_tag = excluded.sense_tag, favorited_at = excluded.favorited_at, created_at = excluded.created_at, updated_at = excluded.updated_at;

  insert into vosli.collections as t (user_id, id, rev, language, kind, name, position, source_id, created_at)
    select account, id, first_record + place, r ->> 'language', r ->> 'kind', r ->> 'name', (r ->> 'position')::integer, source_id, (r ->> 'createdAt')::bigint
    from vosli.records_of(changes, 'collections')
    on conflict (user_id, id) do update set rev = excluded.rev, kind = excluded.kind, name = excluded.name, position = excluded.position, source_id = excluded.source_id, created_at = excluded.created_at;

  -- Whatever a record points at has to be there by now, in the same language.
  select e.entity, vosli.key_of(e.entity, e.r) as key, case
      when (e.word_id is not null and e.word_language is null) or (e.collection_id is not null and e.collection_language is null) or (e.source_id is not null and e.source_language is null) then 'broken_link' else 'invalid' end as problem
    into bad from (
      select r.*,
        case when r.word_id is not null then (select w.language from vosli.words w where w.user_id = account and w.id = r.word_id) end as word_language,
        case when r.collection_id is not null then (select l.language from vosli.collections l where l.user_id = account and l.id = r.collection_id) end as collection_language,
        case when r.source_id is not null then (select s.language from vosli.sources s where s.user_id = account and s.id = r.source_id) end as source_language
      from vosli.records_of(changes, null) r offset 0) e
    where (e.word_id is not null and e.word_language is null) or (e.collection_id is not null and e.collection_language is null) or (e.source_id is not null and e.source_language is null)
      or e.collection_language <> e.word_language or e.source_language <> coalesce(e.word_language, e.r ->> 'language')
      or (e.r ->> 'track' = 'article' and cardinality(vosli.articles_of(e.word_language)) = 0) limit 1;
  if found then
    perform vosli.refuse(bad.problem, bad.entity, bad.key);
  end if;

  insert into vosli.collection_members as t (user_id, collection_id, word_id, rev, language, added_at)
    select account, e.collection_id, e.word_id, first_record + place, (select w.language from vosli.words w where w.user_id = account and w.id = e.word_id), (r ->> 'addedAt')::bigint
    from vosli.records_of(changes, 'collectionMembers') e
    on conflict (user_id, collection_id, word_id) do update set rev = excluded.rev, added_at = excluded.added_at;

  insert into vosli.import_rows as t (user_id, source_id, page, row_index, word_id, rev, language, extracted)
    select account, e.source_id, (r ->> 'page')::integer, (r ->> 'rowIndex')::integer, e.word_id, first_record + place, (select w.language from vosli.words w where w.user_id = account and w.id = e.word_id), r -> 'extracted'
    from vosli.records_of(changes, 'importRows') e
    on conflict (user_id, source_id, page, row_index, word_id) do update set rev = excluded.rev, extracted = excluded.extracted;

  insert into vosli.cards as t (user_id, word_id, track, rev, language, stability, difficulty, state, learning_step, due_at, last_review_at, last_review_day, scheduler_version)
    select account, e.word_id, r ->> 'track', first_record + place, (select w.language from vosli.words w where w.user_id = account and w.id = e.word_id), (f ->> 'stability')::double precision, (f ->> 'difficulty')::double precision, (f ->> 'state')::smallint, (f ->> 'learningStep')::smallint,
      (f ->> 'dueAt')::bigint, (f ->> 'lastReviewAt')::bigint, (f ->> 'lastReviewDay')::integer, r ->> 'schedulerVersion'
    from vosli.records_of(changes, 'cards') e cross join lateral (select r -> 'fsrs') state (f)
    on conflict (user_id, word_id, track) do update set rev = excluded.rev, stability = excluded.stability, difficulty = excluded.difficulty, state = excluded.state, learning_step = excluded.learning_step,
      due_at = excluded.due_at, last_review_at = excluded.last_review_at, last_review_day = excluded.last_review_day, scheduler_version = excluded.scheduler_version;

  -- Of an answer that is here already only the moment and its day may change, as when a clock was repaired.
  select e.id::text as key into bad from vosli.records_of(changes, 'reviewLogs') e
    where (select (t.word_id::text, t.track::text, t.mode, t.result, t.grade, t.scheduler_version, t.hinted, t.retry, t.was_new)
      is distinct from (r ->> 'wordId', r ->> 'track', r ->> 'mode', r ->> 'result', r ->> 'grade', r ->> 'schedulerVersion', (r ->> 'hinted')::boolean, (r ->> 'retry')::boolean, (r ->> 'wasNew')::boolean)
      from vosli.review_logs t where t.user_id = account and t.id = e.id) limit 1;
  if found then
    perform vosli.refuse('invalid', 'reviewLogs', bad.key);
  end if;
  insert into vosli.review_logs as t (user_id, id, word_id, rev, at, day, hinted, retry, was_new, language, mode, track, result, grade, scheduler_version)
    select account, e.id, e.word_id, first_record + place, (r ->> 'at')::bigint, (r ->> 'day')::integer, (r ->> 'hinted')::boolean, (r ->> 'retry')::boolean, (r ->> 'wasNew')::boolean,
      (select w.language from vosli.words w where w.user_id = account and w.id = e.word_id), r ->> 'mode', r ->> 'track', r ->> 'result', r ->> 'grade', r ->> 'schedulerVersion'
    from vosli.records_of(changes, 'reviewLogs') e
    on conflict (user_id, id) do update set rev = excluded.rev, at = excluded.at, day = excluded.day;

  update vosli.libraries l set
    daily_goal = coalesce(m.goal, daily_goal), daily_goal_rev = coalesce(m.goal_rev, daily_goal_rev),
    goal_history = coalesce(m.history, goal_history), goal_history_rev = coalesce(m.history_rev, goal_history_rev),
    dictionary_dismissals = coalesce(m.dismissals, dictionary_dismissals), dictionary_dismissals_rev = coalesce(m.dismissals_rev, dictionary_dismissals_rev)
    from (select
      (array_agg(r -> 'value') filter (where r ->> 'key' = 'dailyGoal'))[1] as goal, max(first_record + place) filter (where r ->> 'key' = 'dailyGoal') as goal_rev,
      (array_agg(r -> 'value') filter (where r ->> 'key' = 'goalHistory'))[1] as history, max(first_record + place) filter (where r ->> 'key' = 'goalHistory') as history_rev,
      (array_agg(r -> 'value') filter (where r ->> 'key' = 'dictionaryDismissals'))[1] as dismissals, max(first_record + place) filter (where r ->> 'key' = 'dictionaryDismissals') as dismissals_rev
      from vosli.records_of(changes, 'meta')) m
    where l.user_id = account and coalesce(m.goal_rev, m.history_rev, m.dismissals_rev) is not null;

  -- The same word or file twice. The constraints find it by themselves; only then is it looked for, so that no request
  -- depends on how the database plans a comparison of the library with itself. A hash two different words share is an
  -- error of its own and joins nothing.
  begin
    set constraints vosli.words_identity, vosli.sources_file immediate;
  exception when unique_violation then
    with twins as materialized (select t.language, t.identity_hash, min(t.identity_key) = max(t.identity_key) as is_same from vosli.words t where t.user_id = account group by 1, 2 having count(*) > 1)
      select 'words' as entity, w.id::text as key, case when twins.is_same then 'duplicate' else 'invalid' end as problem into bad
      from twins join vosli.words w on w.user_id = account and w.language = twins.language and w.identity_hash = twins.identity_hash
      join vosli.records_of(changes, 'words') e on e.id = w.id order by e.place limit 1;
    if not found then
      with twins as materialized (select t.language, t.file_hash from vosli.sources t where t.user_id = account group by 1, 2 having count(*) > 1)
        select 'sources' as entity, s.id::text as key, 'duplicate' as problem into bad
        from twins join vosli.sources s on s.user_id = account and s.language = twins.language and s.file_hash = twins.file_hash
        join vosli.records_of(changes, 'sources') e on e.id = s.id order by e.place limit 1;
    end if;
    perform vosli.refuse(coalesce(bad.problem, 'duplicate'), bad.entity, bad.key);
  end;

  update vosli.libraries set rev = latest where user_id = account;
  -- Nothing may fail after the answer, or a device would drop its notes of what was never written.
  set constraints all immediate;
  return latest;
end
$$;

-- Whoever writes for a learner writes through here, MCP later too, and one request of an account at a time (vosli.enter), so
-- the limit holds to the byte. It is asked of the result: what leaves the account no larger is let in however full it is,
-- also when the limit was lowered below what is there. A deletion leaves a note, which for a small record is larger than the
-- record; so what only takes away is let in as well.
create function vosli.write(account uuid, changes jsonb, before bigint) returns bigint
language plpgsql volatile set search_path = pg_catalog, pg_temp as $$
declare
  most constant bigint := (vosli.plan()).account_full_bytes;
  held constant bigint := vosli.bytes_of(account);
  latest bigint;
  may_grow boolean := false;
begin
  loop
    begin
      perform set_config('vosli.grown', '0', true);
      latest := vosli.write_changes(account, changes, before);
      update vosli.libraries set bytes = bytes + current_setting('vosli.grown')::bigint where user_id = account;
      perform set_config('vosli.grown', '', true);
      if not may_grow and vosli.bytes_of(account) > greatest(most, held) then
        raise exception using errcode = 'VS002', message = 'account_full';
      end if;
      return latest;
    exception when sqlstate 'VS002' then
      if not vosli.only_takes_away(account, changes) then
        raise;
      end if;
      may_grow := true;
    end;
  end loop;
end
$$;

create function public.push(bytea) returns json
language plpgsql volatile security definer set search_path = pg_catalog, pg_temp set statement_timeout = '25s' as $$
declare
  most constant record := vosli.limits();
  plan constant record := vosli.plan();
  account constant uuid := vosli.account();
  gate json := vosli.enter(account, octet_length($1));
  body text;
  request jsonb;
  changes jsonb;
  transfer jsonb;
  latest bigint;
  parts integer;
  bytes bigint;
  code text;
  detail text;
begin
  if gate is not null then
    return gate;
  end if;
  if (select is_held from vosli.libraries where user_id = account) then
    return vosli.answer(503, '{"status": "wait", "reason": "busy"}', 3600000);
  end if;
  begin
    if octet_length($1) > most.request_bytes then
      perform vosli.refuse('too_large');
    end if;
    body := convert_from($1, 'UTF8');
    request := body::jsonb;
    if (jsonb_typeof(request) = 'object' and jsonb_typeof(request -> 'format') = 'number') is not true then
      perform vosli.refuse('invalid');
    end if;
    if request -> 'format' <> '1' then
      return vosli.answer(400, '{"status": "format"}');
    end if;
    changes := request -> 'changes';
    transfer := request -> 'transfer';
    if (request - array['format', 'seen', 'changes', 'transfer'] = '{}' and vosli.is_whole(request -> 'seen', 0, 9007199254740991)
      and jsonb_typeof(changes) = 'array' and jsonb_array_length(changes) > 0
      and (transfer is null or (jsonb_typeof(transfer) = 'object' and transfer - array['id', 'part', 'last'] = '{}'
        and vosli.is_id(transfer -> 'id') and vosli.is_whole(transfer -> 'part', 0, 999) and jsonb_typeof(transfer -> 'last') = 'boolean'))) is not true then
      perform vosli.refuse('invalid');
    end if;

    -- Whoever builds on another revision has not seen everything yet.
    select rev into latest from vosli.libraries where user_id = account for update;
    if (request ->> 'seen')::bigint <> latest then
      return vosli.answer(409, jsonb_build_object('status', 'stale', 'rev', latest));
    end if;

    -- Full. What only takes away is let in, or nobody could make room.
    if (select is_full from vosli.watch()) and (transfer is not null or not vosli.only_takes_away(account, changes)) then
      return vosli.answer(503, '{"status": "wait", "reason": "full"}', 3600000);
    end if;

    -- A setting is measured as it came, since jsonb adds spaces.
    select r ->> 'key' into code from json_array_elements(body::json -> 'changes') c cross join lateral (select c -> 'record') record (r)
      where request @? '$.changes[*] ? (@.table == "meta")' and c ->> 'table' = 'meta' and octet_length(r::text) > most.setting_bytes limit 1;
    if found then
      perform vosli.refuse('too_large', 'meta', code);
    end if;

    if transfer is not null then
      -- What a part holds is not known to take away before all are there, so none is kept for an account that is full.
      if vosli.bytes_of(account) >= plan.account_full_bytes then
        raise exception using errcode = 'VS002', message = 'account_full';
      end if;
      delete from vosli.transfer_parts where user_id = account and arrived_at < now() - make_interval(mins => plan.pending_minutes);
      -- Room for as many as three devices at once. What was broken off makes room by itself.
      if (select sum(p.bytes) from vosli.transfer_parts p where p.user_id = account and p.transfer <> (request #>> '{transfer,id}')::uuid) + octet_length($1) > plan.pending_bytes then
        return vosli.answer(503, '{"status": "wait", "reason": "busy"}', 600000);
      end if;
      -- The last part writes the whole group, however small it is itself.
      if (transfer ->> 'last')::boolean and octet_length($1) <= plan.large_bytes and not vosli.take_place() then
        return vosli.answer(503, '{"status": "wait", "reason": "busy"}');
      end if;
      insert into vosli.transfer_parts (user_id, transfer, part, changes, bytes) values (account, (transfer ->> 'id')::uuid, (transfer ->> 'part')::integer, changes, octet_length($1));
      select count(*), sum(p.bytes) into parts, bytes from vosli.transfer_parts p where p.user_id = account and p.transfer = (request #>> '{transfer,id}')::uuid;
      if bytes > most.transfer_bytes then
        perform vosli.refuse('too_large');
      end if;
      if not (transfer ->> 'last')::boolean then
        return vosli.answer(200, jsonb_build_object('status', 'ok', 'rev', latest, 'now', vosli.present()));
      end if;
      if parts <> (transfer ->> 'part')::integer + 1 then
        perform vosli.refuse('invalid');
      end if;
      select jsonb_agg(c order by p.part, place) into changes from vosli.transfer_parts p cross join lateral jsonb_array_elements(p.changes) with ordinality e (c, place)
        where p.user_id = account and p.transfer = (request #>> '{transfer,id}')::uuid;
      delete from vosli.transfer_parts p where p.user_id = account and p.transfer = (request #>> '{transfer,id}')::uuid;
    end if;

    latest := vosli.write(account, changes, latest);
    return vosli.answer(200, jsonb_build_object('status', 'ok', 'rev', latest, 'now', vosli.present()));
  exception
    when sqlstate 'VS001' then
      get stacked diagnostics code = message_text, detail = pg_exception_detail;
      return vosli.answer(422, jsonb_build_object('status', 'refused', 'code', code) || detail::jsonb);
    when sqlstate 'VS002' then
      return vosli.answer(503, '{"status": "wait", "reason": "storage"}', 3600000);
    when foreign_key_violation then
      return vosli.answer(422, '{"status": "refused", "code": "broken_link"}');
    when data_exception or integrity_constraint_violation or cardinality_violation or statement_too_complex then
      return vosli.answer(422, '{"status": "refused", "code": "invalid"}');
    when query_canceled or others then
      -- Nothing is wrong with the request. The learner's text is in no log.
      raise warning 'vosli push failed: %', sqlstate;
      return vosli.answer(503, '{"status": "wait", "reason": "busy"}');
  end;
end
$$;

/* The account: how many words it holds, before anything of a device is joined with it, and its end. */

create function public.account_words() returns json
language plpgsql volatile security definer set search_path = pg_catalog, pg_temp set statement_timeout = '25s' as $$
declare
  account constant uuid := vosli.account();
  gate constant json := vosli.enter(account, 0);
begin
  if gate is not null then
    return gate;
  end if;
  return json_build_object('status', 'ok', 'words', (select count(*) from vosli.words where user_id = account));
end
$$;

-- When the person of this session last signed in with Google, in seconds. A renewed token carries the same moment on, so
-- renewing a session never makes it recent. The token is signed, so nobody else can write it.
create function vosli.signed_in_at() returns numeric
language sql stable set search_path = pg_catalog, pg_temp as $$
  select max((entry ->> 'timestamp')::numeric)
  from (select nullif(current_setting('request.jwt.claims', true), '')::jsonb -> 'amr' as amr) session
    cross join jsonb_array_elements(case when jsonb_typeof(amr) = 'array' then amr else '[]' end) entry
  where jsonb_typeof(entry) = 'object' and entry ->> 'method' = 'oauth' and jsonb_typeof(entry -> 'timestamp') = 'number'
$$;

-- Everything of an account hangs on its row in auth.users and goes with it, the sessions of every device too. Owned by
-- postgres, since nobody else may touch the accounts. Only delete_account calls it, with the account of the session. What the
-- account used today stays in the sum of the project.
create function vosli.remove_account(account uuid) returns void
language sql volatile security definer set search_path = pg_catalog, pg_temp as $$
  insert into vosli.gone_usage select day, day_requests, sent, received from vosli.usage where user_id = account;
  delete from auth.users where id = account
$$;

-- Asks for a sign-in within ten minutes: a session alone, on a device left open or taken, is not enough. Never refused because
-- of usage limits, and not counted: afterwards there is nothing left to count for. The status code_needed is the name the app
-- knows for it.
create function public.delete_account() returns json
language plpgsql volatile security definer set search_path = pg_catalog, pg_temp set statement_timeout = '25s' as $$
declare
  account constant uuid := vosli.account();
begin
  if account is null then
    return vosli.answer(403, '{"status": "signed_out"}');
  end if;
  if (vosli.signed_in_at() >= vosli.present() / 1000.0 - 600) is not true then
    return vosli.answer(403, '{"status": "code_needed"}');
  end if;
  begin
    -- After what the account is doing right now, as in vosli.enter.
    perform set_config('lock_timeout', '10s', true);
    perform pg_advisory_xact_lock(hashtextextended('vosli work ' || account, 0));
    perform vosli.remove_account(account);
  exception when query_canceled or others then
    raise warning 'vosli delete_account failed: %', sqlstate;
    return vosli.answer(503, '{"status": "wait", "reason": "busy"}', 2000);
  end;
  return vosli.answer(200, '{"status": "ok"}');
end
$$;

/* Who may call them */

revoke all on all functions in schema vosli from public;
grant execute on all functions in schema vosli to vosli_sync;
-- For the administrator, for the triggers, or only called by what runs as postgres.
revoke execute on function vosli.are_settings(jsonb), vosli.measure_accounts(), vosli.large_accounts(bigint), vosli.days(), vosli.capacity(), vosli.alerts(),
  vosli.count_sources(), vosli.count_words(), vosli.count_collections(), vosli.count_collection_members(), vosli.count_import_rows(),
  vosli.count_cards(), vosli.count_review_logs(), vosli.count_deletions() from vosli_sync;

revoke all on function public.pull(bytea), public.push(bytea), public.account_words(), public.delete_account(), public.health() from public, anon, authenticated, service_role;
grant execute on function public.pull(bytea), public.push(bytea), public.account_words(), public.delete_account() to authenticated;
grant execute on function public.health() to anon;

-- These four run as vosli_sync, for which Row Level Security holds. postgres may become that role but does not inherit from
-- it, so a later migration that changes them does so between `set role vosli_sync` and `set role postgres`.
grant vosli_sync to postgres with inherit false, set true;
grant create on schema public to vosli_sync;
alter function public.pull(bytea) owner to vosli_sync;
alter function public.push(bytea) owner to vosli_sync;
alter function public.account_words() owner to vosli_sync;
alter function public.delete_account() owner to vosli_sync;
revoke create on schema public from vosli_sync;
