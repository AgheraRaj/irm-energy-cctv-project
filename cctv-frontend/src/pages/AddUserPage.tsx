import { Topbar } from '../components/Topbar';
import { AddUserForm } from '../features/users/AddUserForm';
import { Users, ArrowLeft } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';

export default function AddUserPage() {
  const navigate = useNavigate();
  const { userId } = useParams<{ userId: string }>();
  const isEdit = !!userId;

  return (
    <div className="min-h-screen w-full bg-canvas flex flex-col">
      <Topbar />

      <main className="flex-1 overflow-y-auto p-6 lg:p-10">
        <div className="max-w-3xl mx-auto">
          <button
            onClick={() => navigate('/admin/users')}
            className="flex items-center gap-2 text-muted-foreground hover:text-heading mb-6 transition-colors group"
          >
            <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
            <span className="text-sm font-semibold uppercase tracking-wider">Back to Users</span>
          </button>

          <div className="flex items-center mb-8 pb-4 border-b border-line">
            <div className="p-3 bg-surface-elevated border border-line rounded-[2px] mr-4">
              <Users className="w-6 h-6 text-brand" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-heading mb-1">
                {isEdit ? 'Edit User' : 'Add User'}
              </h1>
              <p className="text-muted-foreground text-sm">
                {isEdit
                  ? 'Update email or role for this account.'
                  : 'Create a new Admin or Viewer account.'}
              </p>
            </div>
          </div>

          <div className="bg-surface border border-line p-6 lg:p-8 rounded-[0px]">
            <AddUserForm />
          </div>
        </div>
      </main>
    </div>
  );
}
