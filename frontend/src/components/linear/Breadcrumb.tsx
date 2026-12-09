import {
  Activity,
  Columns2,
  FilePlus,
  FolderOpen,
  FolderSync,
  LayoutGrid,
  RotateCcw,
  Save,
  SlidersHorizontal,
} from 'lucide-react';
import { LinearButton } from './LinearButton';
import type { PanelKind } from '../../ipc/types';

export interface BreadcrumbProps {
  workspaceName: string;
  isLoading?: boolean;
  onSync: () => void;
  onProjectNew?: () => void;
  onProjectOpen?: () => void;
  onProjectSave?: () => void;
  isInspectorOpen: boolean;
  onToggleInspector: () => void;
  onTogglePanel: (kind: PanelKind) => void;
  onResetLayout: () => void;
  viewMode: 'workspace' | 'panels';
  onToggleViewMode: () => void;
  hideStudioActions?: boolean;
}

export function Breadcrumb({
  workspaceName,
  isLoading,
  onSync,
  onProjectNew,
  onProjectOpen,
  onProjectSave,
  isInspectorOpen,
  onToggleInspector,
  onTogglePanel,
  onResetLayout,
  viewMode,
  onToggleViewMode,
  hideStudioActions = false,
}: BreadcrumbProps) {
  return (
    <div
      data-testid="linear-breadcrumb"
      className="flex h-11 shrink-0 items-center justify-between gap-4 border-b border-border bg-app px-4"
    >
      {/* Location is shown by the sidebar and subtab tabs; this bar is actions only. */}
      <div className="flex min-w-0 items-center gap-1.5 text-[13px]">
        <span className="truncate font-medium text-fg">{workspaceName}</span>
      </div>

      {/* Right: Studio Controls */}
      <div className="flex shrink-0 items-center gap-1.5">
        {!hideStudioActions && (
          <>
            <LinearButton
              size="sm"
              variant="secondary"
              onClick={onProjectNew}
              title="New project"
            >
              <FilePlus className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">New</span>
            </LinearButton>
            <LinearButton
              size="sm"
              variant="secondary"
              onClick={onProjectOpen}
              title="Open project folder"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">Open</span>
            </LinearButton>
            <LinearButton
              size="sm"
              variant="secondary"
              onClick={onProjectSave}
              title="Save project"
            >
              <Save className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">Save</span>
            </LinearButton>
            <LinearButton
              size="sm"
              variant="secondary"
              onClick={onSync}
              disabled={isLoading}
              title="Refresh session snapshot"
            >
              <FolderSync className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span className="hidden 2xl:inline">Sync</span>
            </LinearButton>
            <LinearButton
              size="sm"
              variant={viewMode === 'panels' ? 'primary' : 'secondary'}
              onClick={onToggleViewMode}
              title="Toggle Split Panel View"
            >
              {viewMode === 'panels' ? (
                <LayoutGrid className="h-3.5 w-3.5" />
              ) : (
                <Columns2 className="h-3.5 w-3.5" />
              )}
              <span className="hidden lg:inline">
                {viewMode === 'panels' ? 'Studio View' : 'Panels'}
              </span>
            </LinearButton>
            <LinearButton
              size="sm"
              variant="ghost"
              onClick={() => onTogglePanel('timeline')}
              title="Open Timeline Panel"
            >
              <Activity className="h-3.5 w-3.5" />
              <span className="sr-only">Open timeline panel</span>
            </LinearButton>
          </>
        )}
        <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
        <LinearButton
          size="sm"
          variant="ghost"
          onClick={onResetLayout}
          title="Reset Panel Layout"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span className="sr-only">Reset panel layout</span>
        </LinearButton>
        <LinearButton
          size="sm"
          variant={isInspectorOpen ? 'primary' : 'secondary'}
          onClick={onToggleInspector}
          title="Toggle Context Inspector"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Inspector</span>
        </LinearButton>
      </div>
    </div>
  );
}
