import { useGridStore, type GridLayout } from '../../store/useGridStore';
import { LayoutGrid, Grid2x2, Grid3X3, Grid, RotateCcw, Eraser } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

export const LayoutToggle = () => {
  const { layout, setLayout, refreshStreams, clearGrid, activeChannels } = useGridStore();
  const hasCameras = activeChannels.some(Boolean);
  const queryClient = useQueryClient();
  const [isRefreshing, setIsRefreshing] = useState(false);

  const layouts: { id: GridLayout; icon: React.ElementType; label: string }[] = [
    { id: '1x1', icon: LayoutGrid, label: '1x1' },
    { id: '2x2', icon: Grid2x2, label: '2x2' },
    { id: '3x3', icon: Grid3X3, label: '3x3' },
    { id: '4x4', icon: Grid, label: '4x4' },
  ];

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      // Invalidate all relevant metadata
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['nvrs'] }),
        queryClient.invalidateQueries({ queryKey: ['station'] }),
        queryClient.invalidateQueries({ queryKey: ['cameras'] }),
      ]);
      
      // Force streams to re-resolve and restart
      refreshStreams();
      
      // Artificial delay to show the animation
      await new Promise(resolve => setTimeout(resolve, 800));
    } catch (error) {
      console.error('Refresh failed:', error);
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="flex items-center justify-between p-2 bg-surface border-t border-line">
      <div className="flex bg-canvas p-1 border border-line rounded-[2px]">
        {layouts.map(({ id, icon: Icon, label }) => (
          <button
            key={id}
            onClick={() => setLayout(id)}
            title={label}
            className={`p-1.5 rounded-[2px] transition-colors ${
              layout === id 
                ? 'bg-brand text-white' 
                : 'text-muted-foreground hover:text-foreground hover:bg-surface-elevated'
            }`}
          >
            <Icon className="w-4 h-4" />
          </button>
        ))}
      </div>

      <div className="flex items-center gap-1">
        <button
          onClick={clearGrid}
          disabled={!hasCameras}
          title="Clear Grid (remove all cameras)"
          aria-label="Clear grid"
          className="p-2 text-muted-foreground hover:text-heading hover:bg-surface-elevated rounded-[2px] transition-all disabled:opacity-40 disabled:pointer-events-none"
        >
          <Eraser className="w-4 h-4" />
        </button>

        <button
          onClick={handleRefresh}
          disabled={isRefreshing}
          title="Refresh Streams & Metadata"
          className="p-2 text-muted-foreground hover:text-heading hover:bg-surface-elevated rounded-[2px] transition-all flex items-center gap-2 group"
        >
          <RotateCcw className={`w-4 h-4 transition-transform duration-700 ${isRefreshing ? 'animate-spin text-brand' : 'group-active:rotate-180'}`} />
        </button>
      </div>
    </div>
  );
};
