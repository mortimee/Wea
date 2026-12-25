import { Download, Image as ImageIcon, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { LibraryItem } from '../types';

interface LibraryViewProps {
  items: LibraryItem[];
  onEditPhoto: (url: string, name: string) => void;
  onDeleteItem: (id: string) => void;
  onOpenPhotoStudio: () => void;
}

export function LibraryView({
  items,
  onEditPhoto,
  onDeleteItem,
  onOpenPhotoStudio,
}: LibraryViewProps) {
  const handleDownload = (item: LibraryItem) => {
    const link = document.createElement('a');
    link.href = item.dataUrl;
    link.download = `${item.name.replace(/[^a-z0-9-_]+/gi, '_')}_lops_ai.jpg`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  if (items.length === 0) {
    return (
      <div className="flex h-full items-center justify-center px-6">
        <div className="max-w-sm text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-200 text-slate-600 dark:bg-white/10 dark:text-slate-300">
            <ImageIcon className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-lg font-semibold text-slate-950 dark:text-white">
            Your library is empty
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
            Save edited photos or video frame snapshots from Photo Studio or Video Studio to revisit
            and download them anytime.
          </p>
          <button
            type="button"
            onClick={onOpenPhotoStudio}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700"
          >
            Open Photo Studio
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-5xl">
        <div className="mb-6 flex items-baseline justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
              Saved Library
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {items.length} saved {items.length === 1 ? 'creation' : 'creations'} stored locally on
              this device
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-[#13161B]"
            >
              <div className="aspect-[4/3] w-full overflow-hidden bg-slate-950">
                <img
                  src={item.dataUrl}
                  alt={item.name}
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="flex flex-1 flex-col justify-between p-3.5">
                <div>
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                    {item.name}
                  </p>
                  <p className="font-mono-tabular mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {item.presetName}
                    {item.width && item.height ? ` · ${item.width}×${item.height}` : ''}
                  </p>
                </div>
                <div className="mt-3 flex items-center gap-1.5 border-t border-slate-100 pt-3 dark:border-white/8">
                  <button
                    type="button"
                    onClick={() => onEditPhoto(item.dataUrl, item.name)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-100 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-200 dark:bg-white/10 dark:text-slate-100 dark:hover:bg-white/20"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownload(item)}
                    title="Download"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteItem(item.id)}
                    title="Delete"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:border-red-300 hover:bg-red-50 hover:text-red-600 dark:border-white/10 dark:text-slate-400 dark:hover:border-red-500/40 dark:hover:bg-red-500/10 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
