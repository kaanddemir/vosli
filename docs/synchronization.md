# Synchronization

How optional accounts and synchronization behave in Vosli, and how the cloud is looked after. This document decides. Fields, limits of texts and the exact checks stand in the code it names.

## Principles

1. **The device comes first.** IndexedDB is what the learner studies from. Learning, importing, exporting and restoring never wait for the network.
2. **Accounts are optional.** Without one no Supabase code is loaded, no request is made and nothing is noted for synchronization.
3. **No quotas for learning.** Nothing counts words, collections, languages or study. In the cloud only the bytes an account keeps are limited, to protect everyone else.
4. **Nothing is lost in silence.** No record is dropped, cut or replaced without the learner's own action or a notice that names the word. History is never shortened.
5. **The learner decides** about signing in, joining libraries, switching accounts and restoring everywhere.
6. **No tracking.** No analytics, fingerprinting or profile of use.

## Where it is

| Part | Place |
| --- | --- |
| Rules for records and lengths | `src/core/records.ts`, `src/core/limits.ts`, `src/data/backupRules.ts`; the same rules check what is pulled |
| Merging | `src/core/sync/`, `src/data/sync/merge.ts` |
| Engine, requests, when it runs | `src/data/sync/`, `src/account/` |
| Database and functions | `supabase/migrations/` |
| Tests | `tests/sync-*.test.ts` against `tests/support/syncServer.ts`; `tests/backend/` in a real PostgreSQL; `e2e/cloud.ts` in the browser |

The rules for a record exist twice, in `src/core/` and in SQL. A change to one is a change to both, and `tests/backend/rules.test.ts` compares them.

## What is synchronized

- **Synchronized:** every table of the library with every field, and of `meta` the keys `dailyGoal`, `goalHistory` and `dictionaryDismissals`.
- **This device only:** the learning language, onboarding, backup reminder, interface settings, practice settings, open sessions, answers as typed and the dictionary cache.
- **Never sent:** PDF, CSV and text files. Their names are, as part of `sources`.

The words are not encrypted end to end: whoever runs the service could read them, and the privacy page says so.

## The `sync` table

It holds the state (`userId`, `cursor` and what applies meanwhile), one row for each unsent change with its `base`, the record before its first unsent change, and held copies that wait for the learner.

- A change and its row are written in one transaction, or neither is. A row whose record is gone means a deletion.
- Without a state row nothing is noted. A device without one is a new device, never one on which everything was deleted.
- Emptying `sync` removes the state and the unsent changes. Held copies stay until the learner has decided, also after signing out, and never go to another account by themselves.
- It is never in a backup, and a backup file that holds it is refused.

**A development database from before this table does not open** (`NewerSchemaError`), and no code may delete or change it. Its owner downloads a backup with the old code, closes every tab, deletes the IndexedDB database `vosli-data` in the developer tools and restores the backup with the new code.

## How devices synchronize

Pull, merge on the device, push. Each account has one number, `rev`; every record written or deleted gets the next one while the account's row is locked. Device clocks never decide what is new.

1. **When.** When the app opens or becomes visible, when the connection returns, and shortly after a change. One tab works for all.
2. **Pull** every page after the cursor. Each record is checked by the rules of a backup.
3. **Merge and apply** in one local transaction, with the cursor. Nothing inside waits for the network.
4. **Push** what is unsent, in parts. A part is written whole or not at all.
5. **Stale** means another device was faster: back to step 2. This also covers a lost answer, since the device finds its own changes equal and writes nothing twice.
6. **Changed meanwhile.** An answer settles only a record that is still as it was sent. For any other, the sent version becomes its `base` and it stays unsent.

- An open question, form or dialog is never changed under the learner (`useBusy`).
- A record is sent whole. `null` clears a field, and an absent mark stays absent, in both directions.
- What belongs together goes in one request: a card with its answers and resets, a new word with what points to it, words that exchange their names. Deletions come first.
- A refused request is split down to the smallest group. That group waits alone, the learner sees which word it is and why, and everything else goes on. A lost connection or a busy server is tried again as it was.
- A group above the largest request goes in parts under a transfer id, and becomes visible with the last one.
- A format or record this version does not know stops synchronization without changing anything, and says so. It is never skipped.
- The cloud checks only `reviewLogs.at` and `words.updatedAt` for dates more than a day ahead, the two by which the app finds a wrong clock. Such a word waits until the learner repairs the dates. `dueAt` lies ahead by nature.
- A merge that would pass a limit of `limits.ts` joins nothing: the cloud's version is held and the learner is asked to shorten the word. A setting above 1 MB waits by itself.

| Answer | HTTP |
| --- | --- |
| `ok` | 200 |
| `format`: unknown to this server | 400 |
| `signed_out`: no session of a person; without a valid token the Data API says 401 | 403 |
| `no_account`: deleted, or its address is not confirmed | 404 |
| `stale` | 409 |
| `refused`, with a fixed code and the record | 422 |
| `wait`: usage limits, with `Retry-After` | 429 |
| `wait`: others at work or out of time; `full`: the project has no room; `storage`: the account has none | 503 |

Calls are POST with the JSON as bytes, so that misshapen requests are counted too. Waiting grows from seconds to 15 minutes, with a random share; `Retry-After` comes first.

## Merging

Each record is compared three ways: `base`, the device and the cloud. **What only one side changed is taken from that side.** On a first synchronization there is no `base`: nothing counts as removed and both sides are joined.

| Both sides changed | Result |
| --- | --- |
| Different fields of a word | Both changes stay |
| Term, article and sense tag | Together from the later `updatedAt`; the cloud's if equal. Named in a notice, as for the plural |
| Meanings | What either added is added, what either removed goes. If nothing would be left, the later list stands |
| `favoritedAt` | By itself, whatever `updatedAt` says. Two marks: the later. A mark and a removal: the device's |
| The same word added on two devices | One word, see below |
| Two words of the cloud edited to the same identity | Both stay; the second gets a sense tag. Named in a notice |
| Answers and resets | All of both sides, by `id` |
| Name or position of a collection, daily goal | The device's unsent change |
| Collections of one name | `custom` ones of one language are joined on a first synchronization only |
| The same file imported twice | One source by language and hash, with its collection, members and rows joined |
| Goal history, accepted dictionary warnings | All of both; for one day the later entry |

Records of different languages are never compared.

**The same word on two devices.** The word the cloud holds keeps its id and the device's is joined into it: meanings together, the earlier `createdAt`, any favorite. Unsent answers, resets, members and rows move to that id, the one case in which an answer changes its word. An answer the account holds for another word is never taken from it. Words with different sense tags are never joined, and a restore joins nothing.

### Cards

All answers and resets of both sides stay, whatever happens to the card. The first rule that applies decides:

1. **One side** changed it, or only one has a card with answers: that card.
2. **Replay.** Each side's card is what its own history leads to: the joined history is replayed from the last reset.
3. **Replay on top of `base`.** A history does not explain the card, but both started from the same `base` and all new answers are later than its last.
4. **Held.** Anything else, two joined words with a reset in either history, and answers of a scheduler version this app does not know.

A held card loses nothing. The device goes on with its own, that skill's unsent records wait, and the learner chooses this device's schedule, the account's, or the one that asks sooner, which is suggested. An unknown scheduler waits for an update of the app instead.

### Answers to an outdated text

An edit on one device can make answers given on another worthless, though they are later. After the text is merged, `affectedTracks` compares what each side answered with the merged text, for each track:

- **Not named:** nothing special.
- **Named for one side:** its answers stay in the history but form no card. The other side's card stands and is not replayed. If it has none with answers, the skill starts over with a reset 1 ms after the last outdated answer.
- **Named for both:** a reset 1 ms after the last answer of either.

Such answers still count for the day they were given on, and the learner is told that the word starts over.

### Repaired moments

A clock repair changes `at` and `day` of an answer under its id, and nothing else of it. So it is an update, never `on conflict do nothing`, and the merge compares with `base` instead of taking the later `at`: a stale copy must not bring the wrong date back. If two devices repaired the same answer, what the cloud accepted first stands. The answer, the reset and the card go in one request.

### Deletions

- A copy without unsent changes never brings a record back, however long its device was away. So `deletions` in the cloud is never cleaned up.
- **A deletion beats changes made elsewhere, but not in silence.** The device that notices holds the whole word with its history, and the learner brings it back, under its ids, or lets it go.
- A deleted collection takes its members with it, never its words, and is named if the other side had changed it. A deleted source that unsent records still need is added again.
- What was added after a deletion stays: a device that receives both applies the deletion first, except to its own unsent additions.

## Accounts

Signing in is with Google, asked for `openid email` alone, with PKCE. No passwords, no email is sent, and Google's tokens are dropped. `src/account/service.ts` is a small client of our own.

- Failing to reach the service is never taken for an ended session. Each refresh token works once, so one tab renews for all.
- `delete_account` needs a sign-in within the last ten minutes, read from the signed `amr`. If the learner chooses an unknown Google account there, the app deletes the empty account this made, and never an older one.

| Situation | What happens |
| --- | --- |
| Words here, the account is empty | Uploaded after the learner agrees |
| Nothing here, the account has words | Downloaded |
| Both have words | A choice: join them (suggested), or replace this device's. A backup is offered first |
| Interrupted first synchronization | Goes on from what was accepted |
| Synchronization turned off, session expired, offline, server down | Learning goes on and changes are noted. The app never signs out or hides words by itself |
| Signing out | A choice: keep the words on this device or remove them. Unsent and held records are named first. `sync` is emptied |
| Another account signs in | Nothing by itself. A choice: add this device's words to it, or replace them after a backup |
| The account is deleted, here or elsewhere | Everything in the cloud goes. The words on the device stay, and it works without an account |

**Backups.** Exporting reads the device alone and asks the server nothing. Held copies are not in the file, and the notice says so. Restoring while signed in is a choice:

- **Only this device:** it is disconnected from the account, which keeps what it has.
- **All devices:** synchronize first, download the present state, replace, and send the difference as ordinary changes. Each record that differs keeps its cloud version as `base`, and answers the account holds keep its `at` and `day`.

Resetting all data is the same choice. For this device alone it also signs out, and is never sent as a deletion of everything.

## Security

- **One way in.** The schema `vosli` is not served and no session may touch its tables. Everything goes through `pull`, `push`, `account_words` and `delete_account`, owned by `vosli_sync`, a role without login for which Row Level Security holds. `health` answers one bit without an account.
- **The account comes from the session**, never from the request. A token with a `client_id` and an anonymous one are refused.
- Every function runs with `search_path = pg_catalog, pg_temp`; an empty path still looks for types among temporary objects first. Only `authenticated` may call the four, and each grant is written out. A migration changes them between `set role vosli_sync` and `set role postgres`.
- **The server checks everything again**, and links and uniqueness before its answer (`set constraints all immediate`), or a commit could fail after the device was told it arrived.
- **Errors** have fixed codes. An SQL error never reaches the client.
- Only the publishable key is in the app. No secret key in the repository, the build or CI.

**The Security Advisor** shows nine warnings that stay on purpose. Any other is new:

- The four functions above are `SECURITY DEFINER` for signed-in users (4), and `health` for `anon` (1): they are the way in.
- Two policies for one step on `gone_usage` (1): one closes the table, the other lets `vosli_sync` add and never read.
- Leaked passwords are not checked (1): nobody has a password.
- `rls_auto_enable` can be called by both roles (2): Supabase's own, and a call is refused.

**In SQL,** look records up by key, one by one, and never join a request with the library: Row Level Security keeps values read from JSON away from an index, and the database then reads the whole library for each record (`tests/backend/large.test.ts`). For the same reason no index of a library table, beside its key, begins with `user_id` unless it is partial.

### Settings of the project

`supabase/config.jsonc` holds how signing in is set. It is never pushed: each change is made by hand in the project, after approval, and written down there. "Write audit logs to the database" under Authentication stays off, or a log of sign-ins remains after an account is deleted.

New accounts are open. Only `enable_signup` in Supabase closes them.

Google Cloud has one project, `Vosli`, in production, whose only redirect address is `https://ditvewenwnnlrxaddqzu.supabase.co/auth/v1/callback`. Google has checked its name and logo. Changing them, or the addresses of the website there, may need a new check.

## The plan

What Supabase includes and what Vosli allows are two things. Supabase's figures are as of December 2026; check them again before the plan changes.

| Supabase | Free | Pro, 25 USD a month |
| --- | --- | --- |
| Database | 500 MB, then possibly read-only | 8 GB of disk, which also holds the log of the database, then 0.125 USD a GB |
| Traffic | 5 GB a month, then requests may be refused | 250 GB, then 0.09 USD a GB |
| Costs | Never | Only the spend cap, on at the start, stops use beyond the plan |
| Without use | Paused after about a week | Not paused |
| Backups of the database | None | Daily, seven days |

The quotas hold for the whole organization, and Vosli sees only its own share. A disk that is 95% full is read-only.

**What Vosli allows** is in `vosli.plan()` and `vosli.limits()` alone. The names are those of the settings.

| Setting | Free | Pro | What happens |
| --- | --- | --- | --- |
| `database_bytes` | 500 MB | 8 GB | What the plan includes |
| `database_warn_bytes` | 350 MB | 5.6 GB | Warning; `tight_sent` holds |
| `database_full_bytes` | 450 MB | 6.4 GB | Only requests that delete are let in |
| `account_warn_bytes` | 100 MB | 400 MB | Warning |
| `account_full_bytes` | 150 MB | 500 MB | The account takes only what leaves it no larger |
| `month_bytes` | 5 GB | 250 GB | What the plan includes |
| `month_warn_bytes`, 30 days | 3.5 GB | 175 GB | Warning; `tight_received` holds |
| `month_full_bytes`, 30 days | 4.5 GB | 225 GB | Synchronization waits |
| `day_warn_bytes` | 500 MB | 10 GB | Warning; `tight_received` holds |
| `day_full_bytes` | 1 GB | 20 GB | Synchronization waits until the day ends in UTC |
| `received`, one account a day | 500 MB | 1 GB | It waits |
| `tight_received` | 200 MB | 650 MB | The same while traffic runs short |
| `sent`, one account a day | 300 MB | the same | It waits |
| `tight_sent` | 20 MB | the same | The same while the database fills up |
| `requests`, one account in five minutes | 300 | the same | It waits |
| `large_bytes`, `large_at_once` | 200 KB, 3 | the same | A further large request waits |
| `pending_bytes`, `pending_minutes` | 36 MB, 60 | the same | Unfinished transfers of one account, then dropped |
| `pending_warn_bytes` | 100 MB | 500 MB | Warning, all accounts together |
| `turned_away_warn`, `new_accounts_warn` | 100, 200 a day | the same | Warning |

Fixed, since the app relies on them: a request 4 MB, a setting 1 MB, a group in parts 12 MB, a page of `pull` 2,000 records or 4 MB, 25 seconds on the server and 30 on the device.

**Changing the plan or a value** needs no migration and holds within half a minute. Unknown names and anything but whole numbers above zero are refused:

```sql
update vosli.project set plan = 'pro' where is_only;   -- or 'free'
update vosli.project set settings = settings || '{"account_full_bytes": 200000000}' where is_only;
update vosli.project set settings = settings - 'account_full_bytes' where is_only;   -- back to the plan's value
select * from vosli.plan(), vosli.limits();            -- what holds now
```

1. Before Pro: the plan belongs to the organization and each running project costs its own server. Vosli moves to an organization of its own first, or the others are paid for too.
2. Keep the spend cap on. The values for Pro assume it.
3. Look at `settings`: a value set by hand for Free would go on under Pro.
4. Raising `account_full_bytes` alone means raising `received` and `tight_received` to at least 1.3 times as much, or a new device never finishes.
5. `large_at_once` rises only with a larger server and after the load test: `BACKEND_LOAD=1 npx vitest run --config vitest.backend.config.ts tests/backend/load.test.ts`, on this computer, never against the project.
6. Back to Free only once the database is below 450 MB and no account needs more than Free allows.

### How limits behave

- They make synchronization wait and never cost data. Nothing is marked as sent, no cursor moves, and the learner sees that it waits, not an error of a word. Deleting the account is never refused.
- `push` and `pull` share one counter for each account. Bytes are counted by the server before compression, in fixed windows in UTC. Refused and misshapen requests count too, so the counter is written first and only the work is undone. A large request without a place counts without its bytes.
- One request of an account works, one waits for at most two seconds, and any further one is turned away.
- Stored are numbers for each account and day, and sums for the project. No words and no IP address.

### What one account may keep

- **What counts** is every record with its share of the indexes, and the note a deletion leaves. Triggers keep the sum in `vosli.libraries.bytes`; settings are added when it is read (`vosli.bytes_of`). It is an estimate, within a quarter of the disk.
- **`vosli.write` holds the limit** and undoes what would pass it.
- **Always possible:** fetching everything, deleting, making records smaller, deleting the account.
- The device is told `storage`, sends its deletions first, then what makes records smaller, and keeps the rest noted. The learner reads that the account is full and that deleting words makes room.

Should the sum ever be wrong, compare and repair it. Both read everything, so seldom:

```sql
select user_id, l.bytes, m.bytes from vosli.libraries l join vosli.measure_accounts() m using (user_id) where l.bytes <> m.bytes;
update vosli.libraries l set bytes = m.bytes from vosli.measure_accounts() m where m.user_id = l.user_id;
```

### The whole project

The first request looks at the project, at most twice a minute, and everyone else reads what it found (`vosli.watch()`).

- These are Vosli's own counters. What Supabase restricts or bills is decided by its meter, on the organization's usage page. Signing in, `health`, logs and other projects are not in ours.
- While the database is full, a request is let in when every change deletes a record that is there or was deleted before. The device sends its remaining deletions by themselves.
- The learner reads that the service is busy and goes on by itself, never that they did something wrong.
- `vosli.usage` counts the day of an account, `gone_usage` what ended or deleted accounts had counted, and `traffic` the sums of each day, kept 400 days. Each request is in exactly one of them, and `vosli.days()` adds them up.

## Looking after it

**Maintenance of the website** (`AGENTS.md`) does not stop synchronization: installed apps go on with the project as before.

**Watching.** `.github/workflows/watch.yml` asks `health` twice a day and fails if something needs a look, for which GitHub writes an email. It runs only from `main`, and GitHub stops it after 60 days without a commit. It reads what the last request found, so a warning stays until the next one; `select needs_look from vosli.watch();` ends it. Once a month, look at the organization's usage page and the Security Advisor.

| Question | In the SQL editor |
| --- | --- |
| What is it about? Names accounts by id, never words | `select * from vosli.alerts();` |
| How full is it? | `select * from vosli.capacity();` |
| Which accounts are large? | `select * from vosli.large_accounts();` |
| The traffic of the last days | `select to_timestamp(day * 86400)::date, * from vosli.days() order by day desc limit 30;` |
| Stop the writing of one account | `update vosli.libraries set is_held = true where user_id = '…';` It still reads and can be deleted. Against abuse of reading, ban the user under Authentication |

If an account becomes too costly, look at sizes, not words, and write to the learner first. Holding it is the last step, and a large library alone is no reason. If `health` is misused, `revoke execute on function public.health() from anon;` closes it and only the automatic email ends.

**Making room.** Deleting rows makes room inside the tables, not on the disk. Nothing here runs by itself or belongs in a migration. By hand, one statement at a time:

1. `vosli.capacity()` and `vosli.large_accounts()` show where the room is. Nobody's words are deleted to make room.
2. `vacuum (analyze) vosli.review_logs;` and the same for other large tables. Always safe.
3. `reindex table concurrently vosli.review_logs;` one table after the other, the smallest first, at a quiet hour. It needs room for a second copy of the indexes. If it breaks off, find what stays behind with `select indexrelid::regclass from pg_index where not indisvalid;` and remove it with `drop index concurrently`.
4. Only if that is not enough, `vacuum full` for one table. It locks the table and needs room for a second copy, so the owner agrees to that table and that moment first.
5. Writing begins again by itself within half a minute once the size is below the limit.

If the database is read-only already, follow Supabase's steps for that first. If real libraries fill it, the plan has to grow.

**Restoring the server.** Never return the database to an earlier state while devices can synchronize. They know the account by its last revision: one that is ahead of the restored server takes over the lower number without an error, does not send again what the server lost, and may later miss changes that reuse those numbers. First there has to be a tested way for every device to join its library with the account anew, as in a first synchronization, without losing words on either side. Until then, keep synchronization stopped and the devices' copies as they are.

## What the tests hold

Each rule here has a test that fails without it, and no change weakens one.

- Random runs with several devices, clocks that differ, lost answers, interruptions and restores end with the same data everywhere, and no answer is missing that the learner was not told about.
- Every row under "Merging" holds in both directions, and a writer in `src/data/` that leaves no note is found.
- One account can neither read, change nor point to records of another. Signed out, nothing answers but `health`.
- Without an account no request is made and `sync` stays empty.
