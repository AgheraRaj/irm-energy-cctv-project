import { Topbar } from '../components/Topbar';
import { Link, useNavigate } from 'react-router-dom';
import { HardDrive, ChevronRight, ArrowLeft, Users, MapPin } from 'lucide-react';
import { DashboardFooter } from '../components/DashboardFooter';

export default function AdminDashboardPage() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen w-full bg-canvas flex flex-col">
      <Topbar />

      <main className="flex-1 overflow-y-auto p-6 lg:p-10">
        <div className="max-w-4xl mx-auto">
          <button
            onClick={() => navigate('/stations')}
            className="flex items-center gap-2 text-muted-foreground hover:text-heading mb-6 transition-colors group"
          >
            <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
            <span className="text-sm font-semibold uppercase tracking-wider">Back to Dashboard</span>
          </button>

          <div className="mb-8">
            <h1 className="text-2xl font-bold tracking-tight text-heading mb-1">Administration</h1>
            <p className="text-muted-foreground text-sm">Manage system resources and hardware.</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Link
              to="/admin/nvrs/add"
              className="bg-surface border border-line p-6 flex flex-col items-start transition-all hover:border-brand hover:bg-surface-raised group"
            >
              <div className="p-3 bg-surface-elevated border border-line rounded-[2px] mb-4 group-hover:border-brand/30 group-hover:bg-brand/10">
                <HardDrive className="w-6 h-6 text-brand" />
              </div>
              <h2 className="text-lg font-bold text-foreground mb-2 flex items-center justify-between w-full">
                Add NVR
                <ChevronRight className="w-5 h-5 text-muted-foreground group-hover:text-brand transition-colors" />
              </h2>
              <p className="text-sm text-muted-foreground">Register a new Network Video Recorder and create its station in one step.</p>
            </Link>

            <Link
              to="/admin/geographic-areas"
              className="bg-surface border border-line p-6 flex flex-col items-start transition-all hover:border-brand hover:bg-surface-raised group"
            >
              <div className="p-3 bg-surface-elevated border border-line rounded-[2px] mb-4 group-hover:border-brand/30 group-hover:bg-brand/10">
                <MapPin className="w-6 h-6 text-brand" />
              </div>
              <h2 className="text-lg font-bold text-foreground mb-2 flex items-center justify-between w-full">
                Add Geographic Area
                <ChevronRight className="w-5 h-5 text-muted-foreground group-hover:text-brand transition-colors" />
              </h2>
              <p className="text-sm text-muted-foreground">Create the geographic areas available for station assignment.</p>
            </Link>

            <Link
              to="/admin/users"
              className="bg-surface border border-line p-6 flex flex-col items-start transition-all hover:border-brand hover:bg-surface-raised group"
            >
              <div className="p-3 bg-surface-elevated border border-line rounded-[2px] mb-4 group-hover:border-brand/30 group-hover:bg-brand/10">
                <Users className="w-6 h-6 text-brand" />
              </div>
              <h2 className="text-lg font-bold text-foreground mb-2 flex items-center justify-between w-full">
                Manage Users
                <ChevronRight className="w-5 h-5 text-muted-foreground group-hover:text-brand transition-colors" />
              </h2>
              <p className="text-sm text-muted-foreground">Create, update, and manage Admin and Viewer accounts.</p>
            </Link>
          </div>
        </div>
      </main>
      <DashboardFooter />
    </div>
  );
}
