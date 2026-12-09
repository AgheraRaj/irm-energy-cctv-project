import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, Navigate, useNavigate } from 'react-router-dom';

import { Topbar } from '../components/Topbar';
import { NVRList } from '../features/nvrs/NVRList';
import { ChannelList } from '../features/cameras/ChannelList';
import { SectionLabel } from '../components/SectionLabel';
import { LayoutToggle } from '../features/grid/LayoutToggle';
import { LiveGrid } from '../features/grid/LiveGrid';
import { DndContext, DragOverlay, closestCenter, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import { useGridStore, getAutoGridLayout } from '../store/useGridStore';
import type { Camera } from '../types/camera';

import { ChevronLeft, ChevronRight, ArrowLeft } from 'lucide-react';

import { useDetection } from '../features/nvrs/useDetection';
import { useNVR } from '../features/nvrs/useNVRs';
import { useChannels } from '../features/cameras/useChannels';

export default function LiveViewPage() {
  const navigate = useNavigate();
  const { stationId } = useParams<{ stationId: string }>();

  // No NVR is selected initially when arriving at a station
  const [selectedNvrId, setSelectedNvrId] = useState<string | null>(null);
  const [selectionVersion, setSelectionVersion] = useState(0);

  const { data: selectedNvr } = useNVR(selectedNvrId);
  const { data: channels, isLoading: isChannelsLoading } = useChannels(selectedNvrId);
  const { startDetection, stopDetection } = useDetection(selectedNvrId);

  const { addChannel, populateGrid, resetGrid, updateNvrMetadata } = useGridStore();
  const autoSelectedKeyRef = useRef<string | null>(null);

  // When station changes or on initial mount, ensure no NVR is selected and grid is reset to 1x1
  useEffect(() => {
    setSelectedNvrId(null);
    autoSelectedKeyRef.current = null;
    resetGrid();
  }, [stationId, resetGrid]);

  // Handler for explicit NVR selection from UI list:
  // immediately clears prior streams and resets grid so ONLY the selected NVR's cameras appear
  const handleSelectNvr = useCallback(
    (nvrId: string) => {
      resetGrid();
      setSelectedNvrId(nvrId);
      setSelectionVersion((v) => v + 1);
    },
    [resetGrid]
  );

  // Automatically select all connected cameras for that selected NVR only and adjust grid layout
  useEffect(() => {
    if (!selectedNvrId) return;
    if (isChannelsLoading || channels === undefined) return;

    const currentKey = `${selectedNvrId}:${selectionVersion}`;
    if (autoSelectedKeyRef.current === currentKey) return;

    // Detect connected & available cameras FOR THAT SELECTED NVR ONLY:
    // real camera (id is present), belonging to selectedNvrId, online (isOnline === true), and active (isActive !== false)
    const connectedCameras = (channels || [])
      .filter((cam): cam is Camera => Boolean(cam && cam.id && cam.nvrId === selectedNvrId && cam.isOnline && cam.isActive !== false))
      .sort((a, b) => a.channel - b.channel);

    // Pick appropriate layout based on connected camera count
    const autoLayout = getAutoGridLayout(connectedCameras.length);

    // Enrich with NVR details if available and reset streamUrl to trigger stream loading
    const enrichedCameras = connectedCameras.map((cam) => ({
      ...cam,
      nvrName: selectedNvr?.name || cam.nvrName,
      stationName: selectedNvr?.station?.name || cam.stationName,
      geographicAreaName: selectedNvr?.station?.city || cam.geographicAreaName,
      streamUrl: undefined, // GridCell will auto-resolve and play
    }));

    populateGrid(autoLayout, enrichedCameras);
    autoSelectedKeyRef.current = currentKey;
  }, [selectedNvrId, selectionVersion, channels, isChannelsLoading, selectedNvr, populateGrid]);

  // Keep active channel metadata in sync if NVR details resolve after channels
  useEffect(() => {
    if (selectedNvr && selectedNvrId) {
      updateNvrMetadata(selectedNvr.id, {
        nvrName: selectedNvr.name,
        stationName: selectedNvr.station?.name,
        geographicAreaName: selectedNvr.station?.city,
      });
    }
  }, [selectedNvr, selectedNvrId, updateNvrMetadata]);

  // Reset grid and stop active streams when navigating away from the live view
  useEffect(() => {
    return () => {
      setSelectedNvrId(null);
      resetGrid();
    };
  }, [resetGrid]);

  useEffect(() => {
    if (selectedNvrId) {
      startDetection(selectedNvrId).catch((err) => {
        console.error('Failed to start detection:', err);
      });
    }

    return () => {
      if (selectedNvrId) {
        stopDetection(selectedNvrId).catch((err) => {
          console.error('Failed to stop detection:', err);
        });
      }
    };
  }, [selectedNvrId, startDetection, stopDetection]);

  const [activeDragData, setActiveDragData] = useState<Camera | null>(null);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  // Channel rows support both click-to-add and drag-to-place. Require a small
  // pointer movement before starting a drag so clicks always use the next
  // available cell instead of the cell under the pointer.
  const sensors = useSensors(useSensor(PointerSensor, {
    activationConstraint: { distance: 8 },
  }));

  if (!stationId) return <Navigate to="/stations" replace />;

  const handleDragStart = (event: any) => {
    setActiveDragData(event.active.data.current as Camera);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveDragData(null);

    if (!over || !active.data.current) return;

    const cellIndex = over.data.current?.index;
    if (cellIndex === undefined) return;

    const draggedCamera = active.data.current as Camera & { fromIndex?: number };
    const camera = useGridStore.getState().activeChannels.find((cam) => cam?.id === draggedCamera.id) ?? draggedCamera;
    if (!camera.isOnline) return;

    // If camera already has a stream — just move it, don't re-resolve
    if (camera.streamUrl) {
      addChannel(camera, cellIndex);
      return;
    }

    // New camera placement — add without streamUrl first (shows loading)
    addChannel({ ...camera, streamUrl: undefined }, cellIndex);
  };

  const handleBackToDashboard = () => {
    setSelectedNvrId(null);
    resetGrid();
    navigate('/stations');
  };

  return (
    <div className="h-screen w-full bg-canvas flex flex-col overflow-hidden">
      <Topbar />

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div className="flex-1 flex overflow-hidden relative">
          {/* Sidebar */}
          <div
            className={`bg-surface border-r border-line flex flex-col shrink-0 transition-all duration-300 ease-in-out relative ${isSidebarCollapsed ? 'w-0 border-none' : 'w-72'
              }`}
          >
            <div className={`flex-1 flex flex-col overflow-hidden transition-opacity duration-200 ${isSidebarCollapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'
              }`}>
              {/* Back Button */}
              <div className="p-4 border-b border-line">
                <button
                  onClick={handleBackToDashboard}
                  className="flex items-center gap-2 text-muted-foreground hover:text-heading transition-colors group w-full"
                >
                  <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform text-brand" />
                  <span className="text-xs font-bold uppercase tracking-widest">Back to Dashboard</span>
                </button>
              </div>

              <SectionLabel>NVR Devices</SectionLabel>

              <div className="h-1/3 overflow-y-auto no-scrollbar border-b border-line">
                <NVRList
                  stationId={stationId!}
                  selectedNvrId={selectedNvrId}
                  onSelectNvr={handleSelectNvr}
                />
              </div>

              <div className="flex items-center justify-between pr-4">
                <SectionLabel>Channels</SectionLabel>
                {selectedNvrId && (
                  <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-brand/10 border border-brand/20">
                    <div className="w-1.5 h-1.5 rounded-full bg-brand animate-pulse" />
                    <span className="text-[10px] font-bold text-brand uppercase tracking-tighter">Scanning</span>
                  </div>
                )}
              </div>
              <ChannelList nvrId={selectedNvrId} nvr={selectedNvr} />
            </div>
            {!isSidebarCollapsed && <LayoutToggle />}

            {/* Floating Collapse/Expand Button (when open) */}
            <button
              onClick={() => setIsSidebarCollapsed(true)}
              className="absolute -right-3 top-1/2 -translate-y-1/2 w-6 h-12 bg-line hover:bg-line-strong border border-line-hover rounded-r-md flex items-center justify-center text-muted-foreground hover:text-heading transition-colors z-20 shadow-lg group"
            >
              <ChevronLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
            </button>
          </div>

          {/* Expand Button (when collapsed) */}
          {isSidebarCollapsed && (
            <button
              onClick={() => setIsSidebarCollapsed(false)}
              className="absolute left-0 top-1/2 -translate-y-1/2 w-6 h-12 bg-line hover:bg-line-strong border border-line-hover border-l-0 rounded-r-md flex items-center justify-center text-muted-foreground hover:text-heading transition-colors z-20 shadow-lg group"
            >
              <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
            </button>
          )}

          {/* Main Grid */}
          <div className="flex-1 min-w-0">
            <LiveGrid />
          </div>
        </div>

        {/* Drag Overlay */}
        <DragOverlay dropAnimation={null}>
          {activeDragData ? (
            <div className="flex items-center px-3 py-2 bg-brand/20 border border-brand rounded-[2px] backdrop-blur-sm opacity-80 shadow-lg">
              <span className="font-mono text-[10px] text-heading w-6 mr-1">
                {activeDragData.channel.toString().padStart(2, '0')}
              </span>
              <span className="text-sm text-heading font-semibold truncate max-w-[120px]">
                {activeDragData.name}
              </span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
