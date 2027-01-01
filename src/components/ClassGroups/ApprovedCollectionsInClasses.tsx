import { useEffect, useState } from 'react';
import { cgm } from '../../lib/cgm';
import { card } from './tokens';

/** Approved collection cards shown alongside original classes in My Classes. */
export const ApprovedCollectionsInClasses = ({ onOpen, showEmpty = false }: { onOpen: (id: number) => void; showEmpty?: boolean }) => {
  const [collections, setCollections] = useState<any[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let live = true;
    void cgm.collections().then((rows: any[]) => {
      if (live) setCollections((Array.isArray(rows) ? rows : []).filter((row) => row.status === 'active'));
    }).catch(() => { if (live) setCollections([]); }).finally(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, []);

  return <>
    {collections.map((collection) => (
      <button
        key={`collection-${collection.id}`}
        type="button"
        onClick={() => onOpen(Number(collection.id))}
        className={`${card} group text-left transition hover:border-emerald-300 hover:shadow-md`}
        data-testid={`my-classes-collection-${collection.id}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-black text-slate-900">{collection.name}</p>
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[9px] font-black uppercase tracking-wider text-emerald-800">PHANTOM approved</span>
        </div>
        <p className="mt-0.5 text-xs font-semibold text-slate-500">{collection.kind === 'classes' ? 'Class collection' : 'Group collection'} · shared workspace</p>
        {collection.description && <p className="mt-2 line-clamp-2 text-xs leading-5 text-slate-600">{collection.description}</p>}
        <p className="mt-2 text-[11px] font-bold uppercase tracking-wider text-emerald-700">{Number(collection.studentCount || 0)} unique students · Open shared workspace</p>
      </button>
    ))}
    {showEmpty && loaded && !collections.length && <div className={`${card} sm:col-span-2`}>
      <p className="text-sm font-black text-slate-800">No active classes or approved shared collections yet.</p>
      <p className="mt-1 text-xs leading-5 text-slate-500">Create a class with the button above or open Collections to build a shared workspace from existing classes or groups. A collection appears here after PHANTOM approves it.</p>
    </div>}
  </>;
};
