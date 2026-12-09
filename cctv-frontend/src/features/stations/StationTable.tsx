import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient, useMutation } from '@tanstack/react-query';

import { toast } from 'sonner'
import {
  Pencil,
  Trash2,
  Loader2,
  Search,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from 'lucide-react';



import { formatDistanceToNow } from 'date-fns';
import { useAllNVRs } from '../nvrs/useNVRs';
import { useGeographicAreas } from '../geographic-areas/useGeographicAreas';
import { useSessionStore } from '../../store/useSessionStore';
import { isAdminOrAbove } from '../../lib/roles';
import { apiService } from '../../services/api';
import { StatusBadge } from '../../components/StatusBadge';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui/table';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../components/ui/alert-dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select';

// ── Main StationTable ─────────────────────────────────────────────────────────
export function StationTable() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useSessionStore();
  const isAdmin = isAdminOrAbove(user?.role);

  const [searchQuery, setSearchQuery] = useState('');
  const [stationFilter, setStationFilter] = useState<string>('all');
  const [geographicAreaFilter, setGeographicAreaFilter] = useState<string>('all');
  const [deleteNvrId, setDeleteNvrId] = useState<string | null>(null);

  // Pagination state
  const [pageSize, setPageSize] = useState<number>(10);
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Reset to first page when search query or filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, stationFilter, geographicAreaFilter]);

  const { data: nvrs, isLoading, isError, error } = useAllNVRs();
  const { data: geographicAreas = [] } = useGeographicAreas();

  // Derive unique stations for the filter dropdown
  const uniqueStations = useMemo(() => {
    if (!nvrs) return [];
    const map = new Map<string, { id: string; name: string; city: string }>();
    nvrs.forEach((nvr) => {
      if (!map.has(nvr.station.id)) {
        map.set(nvr.station.id, nvr.station);
      }
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [nvrs]);

  // Filter NVRs by station and search
  const filteredNVRs = useMemo(() => {
    if (!nvrs) return [];
    return nvrs.filter((nvr) => {
      const matchesStation =
        stationFilter === 'all' || nvr.station.id === stationFilter;
      const matchesGeographicArea =
        geographicAreaFilter === 'all' || nvr.station.city === geographicAreaFilter;
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        nvr.name.toLowerCase().includes(q) ||
        nvr.ip.includes(q) ||
        nvr.station.name.toLowerCase().includes(q) ||
        nvr.station.city.toLowerCase().includes(q);
      return matchesStation && matchesGeographicArea && matchesSearch;
    });
  }, [nvrs, stationFilter, geographicAreaFilter, searchQuery]);

  // Pagination calculations
  const totalItems = filteredNVRs.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const validCurrentPage = Math.min(Math.max(1, currentPage), totalPages);

  const startIndex = (validCurrentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalItems);

  const paginatedNVRs = useMemo(() => {
    return filteredNVRs.slice(startIndex, endIndex);
  }, [filteredNVRs, startIndex, endIndex]);

  const deleteNvr = useMutation({
    mutationFn: (id: string) => apiService.nvrs.delete(id),
    onSuccess: () => {
      toast.success('NVR deleted');
      queryClient.invalidateQueries({ queryKey: ['nvrs'] });
    },
    onError: () => toast.error('Failed to delete NVR'),
  });


  // ── Loading ──────────────────────────────────────────────────────────────────

  if (isLoading) {
    return (
      <div className="w-full h-64 flex flex-col items-center justify-center text-muted-foreground">
        <Loader2 className="w-8 h-8 animate-spin mb-4 text-brand" />
        <p className="text-xs uppercase tracking-widest font-bold">Loading NVR Data</p>
      </div>
    );
  }

  // ── Error ────────────────────────────────────────────────────────────────────
  if (isError) {
    return (
      <div className="w-full p-6 border border-critical-deep bg-critical-deep/10 text-critical-soft flex items-start gap-3">
        <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
        <div>
          <h3 className="font-semibold mb-1">Failed to load NVRs</h3>
          <p className="text-sm">{(error as any)?.message || 'An unexpected error occurred.'}</p>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* ── Filters bar ───────────────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row gap-3 mb-4">
        {/* Search */}
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
          <input
            type="text"
            placeholder="Search by NVR name, IP or station..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full h-8 bg-surface border border-line pl-10 pr-3 text-sm text-foreground focus:outline-none focus:border-brand transition-colors rounded-[0px]"
          />
        </div>

        {/* Station filter */}
        <Select value={stationFilter} onValueChange={setStationFilter}>
          <SelectTrigger className="w-full sm:w-56 h-10 bg-surface border-line text-foreground rounded-[0px]">

            <SelectValue placeholder="All Stations" />
          </SelectTrigger>
          <SelectContent className="bg-surface border-line text-foreground">
            <SelectItem value="all" className="focus:bg-brand focus:text-white">All Stations</SelectItem>
            {uniqueStations.map((s) => (
              <SelectItem key={s.id} value={s.id} className="focus:bg-brand focus:text-white">
                {s.name} — {s.city}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* Geographic area filter */}
        <Select value={geographicAreaFilter} onValueChange={setGeographicAreaFilter}>
          <SelectTrigger className="w-full sm:w-56 h-10 bg-surface border-line text-foreground rounded-[0px]">
            <SelectValue placeholder="All Geographic Areas" />
          </SelectTrigger>
          <SelectContent className="bg-surface border-line text-foreground">
            <SelectItem value="all" className="focus:bg-brand focus:text-white">All Geographic Areas</SelectItem>
            {geographicAreas.map((area) => (
              <SelectItem key={area.id} value={area.name} className="focus:bg-brand focus:text-white">
                {area.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* ── Table ─────────────────────────────────────────────────────────────── */}
      {filteredNVRs.length === 0 ? (
        <div className="w-full flex flex-col items-center justify-center p-12 text-muted-foreground border border-line">
          <span className="font-mono text-xl text-faint block mb-2">00</span>
          <p className="text-sm font-semibold uppercase tracking-widest">No NVRs found</p>
          <p className="text-xs mt-1">Try adjusting your search or station filter.</p>
        </div>
      ) : (
        <div className="border border-line rounded-[0px] overflow-hidden bg-canvas">
          <div className="overflow-x-auto">
            <Table className="min-w-[760px]">
              <TableHeader>
                <TableRow className="bg-surface border-b border-line hover:bg-surface">
                  <TableHead className="text-muted-foreground text-xs font-bold uppercase tracking-wider">Station</TableHead>
                  <TableHead className="text-muted-foreground text-xs font-bold uppercase tracking-wider">NVR Name & IP</TableHead>
                  <TableHead className="text-muted-foreground text-xs font-bold uppercase tracking-wider">Type</TableHead>
                  <TableHead className="text-muted-foreground text-xs font-bold uppercase tracking-wider">Status</TableHead>
                  <TableHead className="text-muted-foreground text-xs font-bold uppercase tracking-wider">Last Seen / Offline Since</TableHead>
                  {isAdmin && (
                    <TableHead className="text-muted-foreground text-xs font-bold uppercase tracking-wider text-right">Actions</TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedNVRs.map((nvr) => (
                  <TableRow
                    key={nvr.id}
                    className="bg-canvas border-b border-line hover:bg-surface transition-colors"
                  >
                    {/* Station */}
                    <TableCell>
                      <div className="flex flex-col">
                        <button
                          onClick={() => navigate(`/live/${nvr.station.id}`)}
                          className="text-sm font-bold text-foreground hover:text-brand transition-colors text-left"
                        >
                          {nvr.station.name}
                        </button>
                        <span className="text-[10px] text-muted-foreground">{nvr.station.city}</span>
                      </div>
                    </TableCell>

                    {/* NVR Name & IP */}
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="text-sm font-semibold text-foreground">{nvr.name}</span>
                        <span className="text-[10px] font-mono text-muted-foreground mt-0.5">{nvr.ip}</span>
                        {(nvr.rtspPort || nvr.httpPort) && (
                          <span className="text-[9px] font-mono text-faint mt-0.5">
                            {nvr.rtspPort && `RTSP:${nvr.rtspPort}`}
                            {nvr.rtspPort && nvr.httpPort && ' · '}
                            {nvr.httpPort && `HTTP:${nvr.httpPort}`}
                          </span>
                        )}
                      </div>
                    </TableCell>

                    {/* Type */}
                    <TableCell>
                      <Badge
                        variant="secondary"
                        className={`text-[10px] font-mono rounded-[2px] px-2 py-0.5 ${
                          nvr.type === 'HIKVISION'
                            ? 'bg-brand/15 text-brand border border-brand/30'
                            : 'bg-violet/15 text-violet-soft border border-violet/30'
                        }`}
                      >
                        {nvr.type}
                      </Badge>
                    </TableCell>

                    {/* Status */}
                    <TableCell>
                      <StatusBadge status={nvr.status as any} />
                    </TableCell>

                    {/* Last Seen / Offline Since */}
                    <TableCell>
                      <div className="flex flex-col gap-0.5">
                        {nvr.lastSeenAt && (
                          <span className="text-sm font-mono text-muted-foreground">
                            Seen: {formatDistanceToNow(new Date(nvr.lastSeenAt))} ago
                          </span>
                        )}
                        {nvr.offlineSince && nvr.status === 'offline' && (
                          <span className="text-[10px] font-mono text-critical/70">
                            Offline: {formatDistanceToNow(new Date(nvr.offlineSince))} ago
                          </span>
                        )}
                        {!nvr.lastSeenAt && !nvr.offlineSince && (
                          <span className="text-[10px] text-faint">—</span>
                        )}
                      </div>
                    </TableCell>

                    {/* Actions */}
                    {isAdmin && (
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-muted-foreground hover:text-heading hover:bg-line"
                            title="Edit NVR"
                            onClick={() => navigate(`/admin/nvrs/edit/${nvr.id}`)}
                          >
                            <Pencil className="w-3.5 h-3.5 text-brand" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-muted-foreground hover:text-critical hover:bg-critical/10"
                            title="Delete NVR"
                            onClick={() => setDeleteNvrId(nvr.id)}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* ── Pagination Controls ───────────────────────────────────────────── */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 px-4 py-3 bg-surface border-t border-line">
            {/* Record count indicator */}
            <div className="text-xs text-muted-foreground">
              Showing{' '}
              <span className="font-mono text-foreground font-medium">
                {totalItems === 0 ? 0 : startIndex + 1}
              </span>
              –
              <span className="font-mono text-foreground font-medium">
                {endIndex}
              </span>{' '}
              of{' '}
              <span className="font-mono text-foreground font-semibold">
                {totalItems}
              </span>{' '}
              records
            </div>

            {/* Pagination actions */}
            <div className="flex flex-wrap items-center gap-4 sm:gap-6">
              {/* Page-size selector */}
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground whitespace-nowrap">Records per page:</span>
                <Select
                  value={String(pageSize)}
                  onValueChange={(val) => {
                    setPageSize(Number(val));
                    setCurrentPage(1);
                  }}
                >
                  <SelectTrigger className="h-8 w-[72px] bg-surface-raised border-line text-foreground text-xs rounded-[2px] focus:ring-0 focus:border-brand">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-surface-raised border-line text-foreground">
                    <SelectItem value="10" className="focus:bg-brand focus:text-white text-xs">10</SelectItem>
                    <SelectItem value="25" className="focus:bg-brand focus:text-white text-xs">25</SelectItem>
                    <SelectItem value="50" className="focus:bg-brand focus:text-white text-xs">50</SelectItem>
                    <SelectItem value="100" className="focus:bg-brand focus:text-white text-xs">100</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Page navigation */}
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground mr-2">
                  Page <span className="font-mono font-medium text-heading">{validCurrentPage}</span> of{' '}
                  <span className="font-mono text-muted-foreground">{totalPages}</span>
                </span>

                <Button
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 bg-surface-raised border-line text-muted-foreground hover:text-heading hover:bg-surface-hover hover:border-line-focus disabled:opacity-30 disabled:pointer-events-none rounded-[2px]"
                  onClick={() => setCurrentPage(1)}
                  disabled={validCurrentPage <= 1}
                  title="First page"
                >
                  <ChevronsLeft className="w-3.5 h-3.5" />
                </Button>

                <Button
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 bg-surface-raised border-line text-muted-foreground hover:text-heading hover:bg-surface-hover hover:border-line-focus disabled:opacity-30 disabled:pointer-events-none rounded-[2px]"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={validCurrentPage <= 1}
                  title="Previous page"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </Button>

                <Button
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 bg-surface-raised border-line text-muted-foreground hover:text-heading hover:bg-surface-hover hover:border-line-focus disabled:opacity-30 disabled:pointer-events-none rounded-[2px]"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={validCurrentPage >= totalPages}
                  title="Next page"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </Button>

                <Button
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 bg-surface-raised border-line text-muted-foreground hover:text-heading hover:bg-surface-hover hover:border-line-focus disabled:opacity-30 disabled:pointer-events-none rounded-[2px]"
                  onClick={() => setCurrentPage(totalPages)}
                  disabled={validCurrentPage >= totalPages}
                  title="Last page"
                >
                  <ChevronsRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete NVR confirmation ────────────────────────────────────────────── */}
      <AlertDialog open={!!deleteNvrId} onOpenChange={(o) => !o && setDeleteNvrId(null)}>
        <AlertDialogContent className="bg-surface border border-line text-foreground rounded-[2px]">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-heading">Delete NVR?</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              This will permanently remove the NVR and all associated camera data. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-surface-elevated border border-line text-foreground hover:bg-line rounded-[2px]">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-critical hover:bg-critical-hover text-white rounded-[2px]"
              onClick={() => {
                if (deleteNvrId) deleteNvr.mutate(deleteNvrId);
                setDeleteNvrId(null);
              }}
            >
              Delete NVR
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
