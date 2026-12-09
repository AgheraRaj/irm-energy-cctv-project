import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { DndContext, DragOverlay, closestCenter, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import {
  AlertCircle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Loader2,
  Pencil,
  Plus,
  Save,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

import { Topbar } from '../components/Topbar';
import { SectionLabel } from '../components/SectionLabel';
import { LayoutToggle } from '../features/grid/LayoutToggle';
import { LiveGrid } from '../features/grid/LiveGrid';
import { CameraPicker } from '../features/custom-grids/CameraPicker';
import {
  gridSignature,
  gridToSlots,
  slotsToCells,
  useCustomGrid,
  useCustomGrids,
  useDeleteCustomGrid,
  useSaveCustomGrid,
} from '../features/custom-grids/useCustomGrids';
import { getSlotCount, useGridStore, type GridLayout } from '../store/useGridStore';
import type { Camera } from '../types/camera';
import type { CustomGrid } from '../types/customGrid';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../components/ui/alert-dialog';

const NEW_GRID_LAYOUT: GridLayout = '2x2';
const HOME_KEY = 'home';
const NEW_KEY = 'new';

/**
 * Custom camera grids: build a live grid from cameras of ANY station, save it
 * under a name, and re-open it later. Re-uses the live view's grid store,
 * cells (stream connect/retry, offline display) and layout toggle.
 *
 *   /grids          -> start screen: pick a saved grid or create one (no streams)
 *   /grids/new      -> create a grid (camera picker shown)
 *   /grids/:gridId  -> view a saved grid; "Edit" shows the camera picker
 */
export default function CustomGridsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { gridId } = useParams<{ gridId: string }>();
  const isNew = gridId === 'new';
  const currentId = gridId && !isNew ? gridId : null;
  const isHome = !gridId;

  const { data: grids, isLoading: isLoadingGrids } = useCustomGrids();
  const { data: grid, isLoading: isLoadingGrid, isError: isGridError } = useCustomGrid(currentId);
  const saveGrid = useSaveCustomGrid();
  const deleteGrid = useDeleteCustomGrid();

  const layout = useGridStore((s) => s.layout);
  const activeChannels = useGridStore((s) => s.activeChannels);

  const [name, setName] = useState('');
  const [saved, setSaved] = useState<{ name: string; signature: string }>({ name: '', signature: '' });
  const [isEditing, setIsEditing] = useState(false);
  // Which grid version is in the store: "home", "new" or "<id>:<updatedAt>".
  const loadedKeyRef = useRef<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null); // render-time mirror
  const nameInputRef = useRef<HTMLInputElement>(null);

  const [pendingNav, setPendingNav] = useState<string | null>(null); // path waiting on "discard changes?"
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [dragCamera, setDragCamera] = useState<Camera | null>(null);

  // ── Load the right content into the live grid store ───────────────────────
  const loadIntoStore = useCallback((key: string, layout: GridLayout, slots: (Camera | null)[], gridName: string) => {
    useGridStore.setState({ layout, activeChannels: slots });
    setName(gridName);
    setSaved({ name: gridName, signature: gridSignature(layout, slotsToCells(slots)) });
    setIsEditing(false);
    loadedKeyRef.current = key;
    setLoadedKey(key);
  }, []);

  const loadBlank = useCallback(
    (key: string) => {
      const blankLayout = key === HOME_KEY ? '1x1' : NEW_GRID_LAYOUT;
      loadIntoStore(key, blankLayout, new Array(getSlotCount(blankLayout)).fill(null), '');
    },
    [loadIntoStore],
  );

  const loadSaved = useCallback(
    (g: CustomGrid) => loadIntoStore(`${g.id}:${g.updatedAt}`, g.layout, gridToSlots(g), g.name),
    [loadIntoStore],
  );

  useEffect(() => {
    if (isHome || isNew) {
      const key = isHome ? HOME_KEY : NEW_KEY;
      if (loadedKeyRef.current !== key) loadBlank(key);
      return;
    }
    if (!grid || grid.id !== currentId) return;
    // Same version already shown -> keep it (streams keep running).
    if (loadedKeyRef.current === `${grid.id}:${grid.updatedAt}`) return;
    loadSaved(grid);
  }, [isHome, isNew, currentId, grid, loadBlank, loadSaved]);

  // Leaving the page stops every stream. Clearing the key also makes the
  // loader run again after React StrictMode's dev-only unmount/remount.
  useEffect(
    () => () => {
      useGridStore.getState().resetGrid();
      loadedKeyRef.current = null;
    },
    [],
  );

  // ── Unsaved changes ────────────────────────────────────────────────────────
  const currentCells = useMemo(() => slotsToCells(activeChannels), [activeChannels]);
  const isLoaded = isNew ? loadedKey === NEW_KEY : currentId ? loadedKey?.startsWith(`${currentId}:`) ?? false : false;
  const isDirty =
    isLoaded && (gridSignature(layout, currentCells) !== saved.signature || name.trim() !== saved.name);
  // Creating, pressed Edit, or changed cells straight on the grid (drag / remove / layout).
  const editing = isNew || isEditing || isDirty;

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  const goTo = (path: string) => {
    if (path === location.pathname) return;
    if (isDirty) setPendingNav(path);
    else navigate(path);
  };

  // ── Status summary (offline handling) ──────────────────────────────────────
  const placed = activeChannels.filter((c): c is Camera => !!c);
  const onlineCount = placed.filter((c) => c.isOnline).length;
  const offlineCount = placed.length - onlineCount;

  // ── Actions ────────────────────────────────────────────────────────────────
  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error('Give the grid a name before saving.');
      nameInputRef.current?.focus();
      return;
    }
    if (currentCells.length === 0) {
      toast.error('Add at least one camera before saving.');
      return;
    }
    try {
      const result = await saveGrid.mutateAsync({
        id: currentId,
        input: { name: trimmed, layout, cells: currentCells },
      });
      // Mark this version as loaded so the refreshed query doesn't reload the
      // store (which would restart every stream).
      loadedKeyRef.current = `${result.id}:${result.updatedAt}`;
      setLoadedKey(loadedKeyRef.current);
      setName(result.name);
      setSaved({ name: result.name, signature: gridSignature(layout, currentCells) });
      setIsEditing(false);
      toast.success(currentId ? 'Grid updated' : 'Grid saved', { description: result.name });
      if (!currentId) navigate(`/grids/${result.id}`, { replace: true });
    } catch (err) {
      const e = err as { response?: { data?: { message?: string; error?: string } }; message?: string };
      toast.error(e.response?.data?.message || e.response?.data?.error || e.message || 'Could not save the grid.');
    }
  };

  /** Cancel editing: back to the saved version (or the start screen for a new grid). */
  const handleCancel = () => {
    if (isNew) {
      goTo('/grids');
      return;
    }
    if (grid) loadSaved(grid);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const { id, name: deletedName } = deleteTarget;
    setDeleteTarget(null);
    try {
      await deleteGrid.mutateAsync(id);
      toast.success('Grid deleted', { description: deletedName });
      if (id === currentId) navigate('/grids', { replace: true });
    } catch {
      toast.error('Could not delete the grid.');
    }
  };

  // ── Drag & drop: picker → cell, and cell ↔ cell (swap) ─────────────────────
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));

  const handleDragStart = (event: DragStartEvent) => {
    setDragCamera((event.active.data.current as Camera) ?? null);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setDragCamera(null);
    const { active, over } = event;
    const targetIndex = over?.data.current?.index as number | undefined;
    const data = active.data.current as (Camera & { fromIndex?: number }) | undefined;
    if (targetIndex === undefined || !data?.id) return;

    const { fromIndex, ...camera } = data;
    const store = useGridStore.getState();

    if (fromIndex !== undefined) {
      // Moving a placed camera: swap with whatever is in the target cell.
      if (fromIndex === targetIndex) return;
      const next = [...store.activeChannels];
      const source = next[fromIndex];
      next[fromIndex] = next[targetIndex];
      next[targetIndex] = source;
      useGridStore.setState({ activeChannels: next });
      return;
    }

    // From the picker: place (replaces the cell's camera; removes duplicates).
    store.addChannel({ ...(camera as Camera), streamUrl: undefined }, targetIndex);
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  const gridNotFound = !!currentId && isGridError;
  const gridLoading = !!currentId && isLoadingGrid;
  const showGrid = !isHome && !gridNotFound && !gridLoading;

  return (
    <div className="h-screen w-full bg-canvas flex flex-col overflow-hidden">
      <Topbar />

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
        <div className="flex-1 flex overflow-hidden relative">
          {/* ── Sidebar ─────────────────────────────────────────────────── */}
          <div className={`bg-surface border-r border-line flex flex-col shrink-0 transition-all duration-300 ease-in-out relative ${isSidebarCollapsed ? 'w-0 border-none' : 'w-80'}`}>
            <div className={`flex-1 min-h-0 flex flex-col overflow-hidden transition-opacity duration-200 ${isSidebarCollapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}>
              <div className="p-4 border-b border-line">
                <button
                  onClick={() => goTo('/stations')}
                  className="flex items-center gap-2 text-muted-foreground hover:text-heading transition-colors group w-full"
                >
                  <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform text-brand" />
                  <span className="text-xs font-bold uppercase tracking-widest">Back to Dashboard</span>
                </button>
              </div>

              {/* Saved grids — full-width header row in the SectionLabel style */}
              <div className="flex items-center justify-between px-4 py-1.5 border-b border-line bg-surface-raised shrink-0">
                <span className="text-[10px] font-bold tracking-widest text-muted-foreground uppercase">Saved Grids</span>
                <button
                  type="button"
                  onClick={() => goTo('/grids/new')}
                  className="flex items-center gap-1 rounded-[2px] border border-brand/30 bg-brand/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-brand hover:bg-brand/20 transition-colors"
                >
                  <Plus className="w-3 h-3" /> New
                </button>
              </div>
              <div className={`overflow-y-auto no-scrollbar p-2 space-y-1 ${editing ? 'max-h-[32%] shrink-0 border-b border-line' : 'flex-1'}`}>
                {isLoadingGrids ? (
                  <div className="flex justify-center p-3"><Loader2 className="w-4 h-4 animate-spin text-brand" /></div>
                ) : !grids || grids.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground leading-relaxed p-2">
                    No saved grids yet. Click <span className="font-bold text-brand">New</span> to create one.
                  </p>
                ) : (
                  grids.map((g) => {
                    const active = g.id === currentId;
                    return (
                      <div
                        key={g.id}
                        className={`group flex items-center gap-2 rounded-[2px] border px-2.5 py-2 transition-colors ${active ? 'border-brand/40 bg-brand/15' : 'border-transparent hover:bg-surface-elevated'}`}
                      >
                        <button type="button" onClick={() => goTo(`/grids/${g.id}`)} className="flex-1 min-w-0 flex items-center gap-2.5 text-left">
                          <LayoutGrid className={`w-4 h-4 shrink-0 ${active ? 'text-brand' : 'text-muted-foreground'}`} />
                          <div className="min-w-0">
                            <p className={`text-xs font-semibold truncate ${active ? 'text-heading' : 'text-foreground'}`}>{g.name}</p>
                            <p className="text-[9px] font-mono uppercase tracking-wider text-muted-foreground">
                              {g.layout} · {g.cameraCount} camera{g.cameraCount === 1 ? '' : 's'}
                            </p>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget({ id: g.id, name: g.name })}
                          title={`Delete "${g.name}"`}
                          aria-label={`Delete grid ${g.name}`}
                          className="p-1 rounded-[2px] text-muted-foreground opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-critical hover:bg-critical/10 transition-all"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Camera picker — only while creating / editing */}
              {editing && showGrid && (
                <>
                  <SectionLabel>Add Cameras</SectionLabel>
                  <div className="flex-1 min-h-0 flex flex-col pt-2">
                    <CameraPicker onGridFull={() => toast.warning('The grid is full (4×4). Remove a camera to add another.')} />
                  </div>
                </>
              )}
            </div>

            {!isSidebarCollapsed && showGrid && <LayoutToggle />}

            <button
              onClick={() => setIsSidebarCollapsed(true)}
              aria-label="Collapse sidebar"
              className="absolute -right-3 top-1/2 -translate-y-1/2 w-6 h-12 bg-line hover:bg-line-strong border border-line-hover rounded-r-md flex items-center justify-center text-muted-foreground hover:text-heading transition-colors z-20 shadow-lg group"
            >
              <ChevronLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
            </button>
          </div>

          {isSidebarCollapsed && (
            <button
              onClick={() => setIsSidebarCollapsed(false)}
              aria-label="Expand sidebar"
              className="absolute left-0 top-1/2 -translate-y-1/2 w-6 h-12 bg-line hover:bg-line-strong border border-line-hover border-l-0 rounded-r-md flex items-center justify-center text-muted-foreground hover:text-heading transition-colors z-20 shadow-lg group"
            >
              <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
            </button>
          )}

          {/* ── Main ────────────────────────────────────────────────────── */}
          <div className="flex-1 min-w-0 flex flex-col">
            {isHome ? (
              /* Start screen: choose a saved grid or create one */
              <div className="flex-1 overflow-y-auto">
                <div className="max-w-4xl mx-auto px-6 py-10">
                  <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
                    <div>
                      <h1 className="text-lg font-bold uppercase tracking-tight text-heading">Custom Grids</h1>
                      <p className="text-xs text-muted-foreground mt-1">
                        Combine cameras from any station into one live view. Open a saved grid, or create a new one.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate('/grids/new')}
                      className="flex items-center gap-2 bg-brand hover:bg-brand/90 text-white rounded-[2px] px-4 py-2 text-xs font-bold uppercase tracking-widest transition-colors"
                    >
                      <Plus className="w-4 h-4" /> Create grid
                    </button>
                  </div>

                  {isLoadingGrids ? (
                    <div className="flex justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-brand" /></div>
                  ) : !grids || grids.length === 0 ? (
                    <div className="border border-dashed border-line rounded-[2px] py-16 flex flex-col items-center text-center px-6">
                      <LayoutGrid className="w-10 h-10 text-faint mb-3" />
                      <p className="text-sm font-bold uppercase tracking-widest text-heading">No saved grids yet</p>
                      <p className="text-xs text-muted-foreground mt-1">Click Create grid to build your first one.</p>
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {grids.map((g) => {
                        const offline = g.cells.filter(
                          (c) => !c.camera || !c.camera.isOnline || c.nvr.status?.toUpperCase() !== 'ONLINE',
                        ).length;
                        const stations = new Set(g.cells.map((c) => c.station.name));
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => navigate(`/grids/${g.id}`)}
                            className="text-left bg-surface border border-line hover:border-brand/50 rounded-[2px] p-4 transition-colors group"
                          >
                            <div className="flex items-center gap-2 mb-2">
                              <LayoutGrid className="w-4 h-4 text-brand shrink-0" />
                              <p className="text-sm font-bold text-heading truncate group-hover:text-brand transition-colors">{g.name}</p>
                            </div>
                            <p className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                              {g.layout} · {g.cameraCount} camera{g.cameraCount === 1 ? '' : 's'}
                            </p>
                            <p className="text-[10px] text-muted-foreground mt-1 truncate" title={[...stations].join(', ')}>
                              {stations.size} station{stations.size === 1 ? '' : 's'}: {[...stations].join(', ')}
                            </p>
                            {offline > 0 && (
                              <p className="flex items-center gap-1 text-[10px] font-mono uppercase text-danger-text mt-2">
                                <WifiOff className="w-3 h-3" /> {offline} offline
                              </p>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <>
                {/* Grid header: name, status, actions */}
                <div className="h-14 border-b border-line bg-surface flex items-center justify-between gap-4 px-4 shrink-0">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-[2px] bg-brand/10 border border-brand/20 flex items-center justify-center shrink-0">
                      <LayoutGrid className="w-4 h-4 text-brand" />
                    </div>
                    <div className="min-w-0">
                      {editing ? (
                        <input
                          ref={nameInputRef}
                          value={name}
                          onChange={(e) => setName(e.target.value.slice(0, 60))}
                          onKeyDown={(e) => { if (e.key === 'Enter') void handleSave(); }}
                          placeholder="Grid name"
                          aria-label="Grid name"
                          autoFocus={isNew}
                          disabled={gridNotFound || gridLoading}
                          className="w-64 max-w-full bg-transparent border-b border-line hover:border-line-hover focus:border-brand text-sm font-bold uppercase tracking-tight text-heading placeholder:normal-case placeholder:font-normal placeholder:text-muted-foreground outline-none transition-colors"
                        />
                      ) : (
                        <h1 className="text-sm font-bold uppercase tracking-tight text-heading truncate">{name || grid?.name}</h1>
                      )}
                      <div className="flex items-center gap-2 mt-0.5 text-[10px] font-mono uppercase tracking-widest">
                        <span className="text-muted-foreground">{layout}</span>
                        <span className="text-muted-foreground">·</span>
                        <span className="text-success-text">{onlineCount} online</span>
                        {offlineCount > 0 && (
                          <span className="flex items-center gap-1 text-danger-text">
                            <WifiOff className="w-3 h-3" /> {offlineCount} offline
                          </span>
                        )}
                        {isNew ? (
                          <span className="text-brand">· New grid</span>
                        ) : isDirty ? (
                          <span className="text-warning">· Unsaved changes</span>
                        ) : editing ? (
                          <span className="text-brand">· Editing</span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {!gridNotFound && !gridLoading && (
                    <div className="flex items-center gap-2 shrink-0">
                      {editing ? (
                        <>
                          <button
                            type="button"
                            onClick={handleCancel}
                            className="flex items-center gap-2 bg-surface-raised hover:bg-surface-elevated border border-line rounded-[2px] px-3 py-1.5 text-xs font-bold uppercase tracking-widest text-muted-foreground hover:text-heading transition-all"
                          >
                            <X className="w-3.5 h-3.5" /> Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSave()}
                            disabled={saveGrid.isPending || (!!currentId && !isDirty)}
                            className="flex items-center gap-2 bg-brand hover:bg-brand/90 text-white rounded-[2px] px-3 py-1.5 text-xs font-bold uppercase tracking-widest transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            {saveGrid.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                            {currentId ? 'Save changes' : 'Save grid'}
                          </button>
                        </>
                      ) : (
                        <>
                          {grid && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget({ id: grid.id, name: grid.name })}
                              className="flex items-center gap-2 bg-surface-raised hover:bg-critical/10 border border-line hover:border-critical/50 rounded-[2px] px-3 py-1.5 text-xs font-bold uppercase tracking-widest text-muted-foreground hover:text-critical transition-all"
                            >
                              <Trash2 className="w-3.5 h-3.5" /> Delete
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setIsEditing(true)}
                            className="flex items-center gap-2 bg-brand hover:bg-brand/90 text-white rounded-[2px] px-3 py-1.5 text-xs font-bold uppercase tracking-widest transition-all"
                          >
                            <Pencil className="w-3.5 h-3.5" /> Edit
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Grid */}
                <div className="flex-1 min-h-0">
                  {gridNotFound ? (
                    <div className="h-full flex flex-col items-center justify-center gap-3 text-center px-6">
                      <AlertCircle className="w-10 h-10 text-danger-text" />
                      <p className="text-sm font-bold uppercase tracking-widest text-heading">Grid not found</p>
                      <p className="text-xs text-muted-foreground">It may have been deleted. Pick another grid or create a new one.</p>
                      <button
                        type="button"
                        onClick={() => navigate('/grids')}
                        className="mt-2 flex items-center gap-1.5 rounded-[2px] border border-brand/40 bg-brand/15 px-3 py-1.5 text-xs font-bold uppercase tracking-widest text-brand hover:bg-brand/25"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" /> All grids
                      </button>
                    </div>
                  ) : gridLoading ? (
                    <div className="h-full flex items-center justify-center">
                      <Loader2 className="w-8 h-8 text-brand animate-spin" />
                    </div>
                  ) : (
                    <LiveGrid />
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        <DragOverlay dropAnimation={null}>
          {dragCamera ? (
            <div className="flex items-center px-3 py-2 bg-brand/20 border border-brand rounded-[2px] backdrop-blur-sm opacity-80 shadow-lg">
              <span className="font-mono text-[10px] text-heading w-6 mr-1">{dragCamera.channel?.toString().padStart(2, '0')}</span>
              <span className="text-sm text-heading font-semibold truncate max-w-[160px]">{dragCamera.name}</span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {/* Discard unsaved changes? */}
      <AlertDialog open={!!pendingNav} onOpenChange={(o) => !o && setPendingNav(null)}>
        <AlertDialogContent className="bg-surface border border-line text-foreground rounded-[2px]">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-heading">Discard unsaved changes?</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              Your changes to this grid have not been saved. Leave without saving?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-surface-elevated border border-line text-foreground hover:bg-line rounded-[2px]">
              Keep editing
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-critical hover:bg-critical-hover text-white rounded-[2px]"
              onClick={() => {
                const path = pendingNav;
                setPendingNav(null);
                if (path) navigate(path);
              }}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete grid? */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent className="bg-surface border border-line text-foreground rounded-[2px]">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-heading">Delete grid?</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              &quot;{deleteTarget?.name}&quot; will be permanently deleted. Cameras and recordings are not affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-surface-elevated border border-line text-foreground hover:bg-line rounded-[2px]">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-critical hover:bg-critical-hover text-white rounded-[2px]"
              onClick={() => void handleConfirmDelete()}
            >
              Delete grid
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
