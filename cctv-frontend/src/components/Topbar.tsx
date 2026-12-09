import { useSessionStore } from '../store/useSessionStore';
import { useGridStore } from '../store/useGridStore';
import { isAdminOrAbove } from '../lib/roles';
import { Settings, LogOut, ChevronDown, Film, LayoutGrid } from 'lucide-react';
import { useNavigate, Link } from 'react-router-dom';

import { Badge } from './ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';

import { apiService } from '../services/api';
import { NvrCapacityBadge } from './NvrCapacityFooter';
import { ThemeToggle } from './ThemeToggle';
import { AltrexLogo } from './AltrexLogo';

export const Topbar = () => {

  const { user, clearSession } = useSessionStore();
  const navigate = useNavigate();

  const handleLogout = async () => {
    try {
      // Try to stop any active scanning before logging out
      const res = await apiService.nvrs.detection.active();
      const activeId = (res.data as any)?.nvrId ?? res.data?.activeNvrIds?.[0];
      if (activeId) {
        await apiService.nvrs.detection.stop(activeId);
      }
    } catch (e) {
      // Ignore errors during logout cleanup
    } finally {
      clearSession();
      navigate('/login');
    }
  };


  const isAdmin = isAdminOrAbove(user?.role);

  return (
    <div className="h-14 border-b border-line bg-surface flex items-center justify-between px-6 shrink-0">
      <div className="flex items-center gap-6">
        <Link
          to="/stations"
          onClick={() => useGridStore.getState().resetGrid()}
          className="flex items-center gap-2 text-heading hover:text-brand-soft transition-colors"
        >
          <AltrexLogo className="h-5 object-contain" />
        </Link>
        <div className="h-4 w-px bg-line" />
        <Link 
          to="/playback" 
          className="text-xs font-bold uppercase tracking-widest text-muted-foreground hover:text-heading transition-colors flex items-center gap-1.5"
        >
          <Film className="w-3.5 h-3.5 text-brand" />
          Recordings
        </Link>
        <Link
          to="/grids"
          className="text-xs font-bold uppercase tracking-widest text-muted-foreground hover:text-heading transition-colors flex items-center gap-1.5"
        >
          <LayoutGrid className="w-3.5 h-3.5 text-brand" />
          Custom Grids
        </Link>
      </div>

      <div className="flex items-center gap-3">

        {/* NVR capacity indicator */}
        <NvrCapacityBadge />
        <div className="h-4 w-px bg-line" />

        <ThemeToggle />

        {isAdmin && (
          <Link
            to="/admin"
            className="p-2 text-muted-foreground hover:text-heading hover:bg-surface-elevated rounded-[2px] transition-colors"
            title="System Administration"
          >
            <Settings className="w-4 h-4" />
          </Link>
        )}

        {/* Profile dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="flex items-center gap-2 px-2 py-1 rounded-[2px] hover:bg-surface-elevated transition-colors group">
              <div className="flex flex-col items-end">
                <span className="text-sm font-semibold text-heading leading-tight">{user?.name}</span>
                <span className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">{user?.role}</span>
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-muted-foreground group-hover:text-heading transition-colors" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-52 bg-surface border border-line text-foreground shadow-xl rounded-[2px] p-1"
          >
            {/* Email — non-clickable */}
            <div className="px-3 py-2">
              <p className="text-xs text-muted-foreground truncate">{user?.email}</p>
              <div className="mt-1.5">
                <Badge
                  variant="secondary"
                  className="text-[10px] font-mono bg-brand/15 text-brand border border-brand/30 px-2 py-0.5 rounded-[2px]"
                >
                  {user?.role?.toUpperCase()}
                </Badge>
              </div>
            </div>

            <DropdownMenuSeparator className="bg-line my-1" />

            <DropdownMenuItem
              onClick={handleLogout}
              className="flex items-center gap-2 px-3 py-2 text-sm text-critical hover:bg-critical/10 cursor-pointer rounded-[2px] focus:bg-critical/10 focus:text-critical"
            >
              <LogOut className="w-4 h-4" />
              Logout
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
};
