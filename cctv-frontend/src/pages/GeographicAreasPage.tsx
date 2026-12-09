import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Loader2, MapPin, Plus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Topbar } from '../components/Topbar';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { apiService } from '../services/api';
import { geographicAreasQueryKey, useGeographicAreas } from '../features/geographic-areas/useGeographicAreas';

export default function GeographicAreasPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const { data: areas = [], isLoading } = useGeographicAreas();

  const createArea = useMutation({
    mutationFn: () => apiService.geographicAreas.create({ name: name.trim() }),
    onSuccess: () => {
      setName('');
      queryClient.invalidateQueries({ queryKey: geographicAreasQueryKey });
      toast.success('Geographic area added');
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message ?? 'Failed to add geographic area');
    },
  });

  return (
    <div className="min-h-screen w-full bg-canvas flex flex-col">
      <Topbar />
      <main className="flex-1 overflow-y-auto p-6 lg:p-10">
        <div className="max-w-3xl mx-auto">
          <button
            onClick={() => navigate('/admin')}
            className="flex items-center gap-2 text-muted-foreground hover:text-heading mb-6 transition-colors group"
          >
            <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
            <span className="text-sm font-semibold uppercase tracking-wider">Back to Admin</span>
          </button>

          <div className="flex items-center mb-8 pb-4 border-b border-line">
            <div className="p-3 bg-surface-elevated border border-line rounded-[2px] mr-4">
              <MapPin className="w-6 h-6 text-brand" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-heading mb-1">Add Geographic Area</h1>
              <p className="text-muted-foreground text-sm">Create the areas available when assigning a station city.</p>
            </div>
          </div>

          <div className="bg-surface border border-line p-6 lg:p-8">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (name.trim()) createArea.mutate();
              }}
              className="flex flex-col sm:flex-row gap-3"
            >
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. New Delhi"
                maxLength={100}
                className="bg-canvas border-line focus-visible:ring-brand"
              />
              <Button type="submit" disabled={!name.trim() || createArea.isPending} className="bg-brand hover:bg-brand/90 shrink-0">
                {createArea.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Plus className="w-4 h-4 mr-2" />}
                Add Area
              </Button>
            </form>

            <div className="mt-8 pt-5 border-t border-line">
              <h2 className="text-xs font-bold uppercase tracking-widest text-muted-foreground mb-3">Saved Geographic Areas</h2>
              {isLoading ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> Loading areas…</div>
              ) : areas.length === 0 ? (
                <p className="text-sm text-muted-foreground">No geographic areas have been added yet.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {areas.map((area) => (
                    <span key={area.id} className="flex items-center gap-1.5 border border-line bg-canvas px-3 py-1.5 text-xs text-foreground">
                      <MapPin className="w-3.5 h-3.5 text-brand" />
                      {area.name}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
