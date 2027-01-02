import type { Collection } from '../../data/types';

/** A checkbox per custom list, shared by the word form and the word's list dialog. */
export function CollectionChecks({ collections, selected, onChange }: { collections: readonly Collection[]; selected: ReadonlySet<string>; onChange: (next: Set<string>) => void }) {
  return (
    <ul class="check-list">
      {collections.map((collection) => (
        <li key={collection.id}>
          <label class="check-row">
            <input
              type="checkbox"
              checked={selected.has(collection.id)}
              onChange={(event) => {
                const next = new Set(selected);
                if (event.currentTarget.checked) next.add(collection.id);
                else next.delete(collection.id);
                onChange(next);
              }}
            />
            <span>{collection.name}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}
