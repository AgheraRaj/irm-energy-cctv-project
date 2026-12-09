import { Topbar } from '../components/Topbar';
import { AddNVRForm } from '../features/nvrs/AddNVRForm';
import { HardDrive, ArrowLeft } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';

export default function AddNVRPage() {
  const navigate = useNavigate();
  const { nvrId } = useParams<{ nvrId: string }>();
  const isEdit = !!nvrId;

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
              <HardDrive className="w-6 h-6 text-brand" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-heading mb-1">
                {isEdit ? 'Edit NVR Device' : 'Add NVR Device'}
              </h1>
              <p className="text-muted-foreground text-sm">
                {isEdit ? 'Update settings for this Network Video Recorder.' : 'Register a new Network Video Recorder to a station.'}
              </p>
            </div>
          </div>
          
          <div className="bg-surface border border-line p-6 lg:p-8 rounded-[0px]">
            <AddNVRForm />
          </div>
        </div>
      </main>
    </div>
  );
}
