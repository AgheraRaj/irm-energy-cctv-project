import { useEffect } from 'react';
import { Topbar } from '../components/Topbar';
import { StationTable } from '../features/stations/StationTable';
import { DashboardFooter } from '../components/DashboardFooter';
import { useGridStore } from '../store/useGridStore';

export default function StationSelectorPage() {
  useEffect(() => {
    useGridStore.getState().resetGrid();
  }, []);

  return (
    <div className="h-screen w-full bg-canvas flex flex-col overflow-hidden">
      <Topbar />

      <main className="flex-1 min-h-0 overflow-y-auto p-6 lg:p-10">
        <div className="max-w-7xl mx-auto">
          <div className="mb-8">
            <h1 className="text-2xl font-bold tracking-tight text-heading mb-1">Stations & NVRs</h1>
            <p className="text-muted-foreground text-sm">Monitor and manage all NVR devices across your surveillance network.</p>
          </div>

          <StationTable />
        </div>
      </main>
      <DashboardFooter />
    </div>
  );
}
