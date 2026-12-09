declare module '@awe/core' {
  import type React from 'react';

  export type ZoneType = 'left' | 'right' | 'bottom' | 'center' | 'floating' | (string & {});

  export interface Panel {
    id: string;
    parentId?: string;
    title: string;
    type: string;
    zone: ZoneType;
    variant?: 'core' | 'standard' | 'window' | 'app-frame' | (string & {});
    headerVariant?: string;
    floatingPos?: { x: number; y: number; width?: number; height?: number; zIndex?: number };
    state?: Record<string, unknown>;
  }

  export interface Layout {
    id: string;
    name: string;
    isSystem?: boolean;
    leftWidth?: number;
    rightWidth?: number;
    bottomHeight?: number;
    panels: Panel[];
  }

  export interface PanelDefinitionOptions {
    icon?: string;
    title?: string;
    description?: string;
    headerVariant?: string;
    [key: string]: unknown;
  }

  export const globalPanelRegistry: {
    register(
      type: string,
      component: React.ComponentType<any>,
      category?: string,
      options?: PanelDefinitionOptions,
    ): void;
  };

  export const globalCommandRegistry: {
    register(def: Record<string, unknown>): void;
    execute(id: string, ctx?: Record<string, unknown>, args?: unknown): unknown;
  };

  export function createSeamLayoutEngine(options?: {
    initialPanels?: Panel[];
    profileId?: string;
  }): unknown;

  export function useWorkspaceState(options: {
    systemLayouts: Layout[];
    defaultActiveLayoutId?: string;
    storagePrefix?: string;
    layoutEngine?: unknown;
  }): any;

  export const WorkspaceLayout: React.ComponentType<any>;
}

declare module '@awe/core/engine' {
  export * from '@awe/core';
}

declare module '@awe/extended' {
  export function registerDefaultVisualizers(): void;
  export function createClassicIdeLayoutEngine(options?: Record<string, unknown>): unknown;
  export function createTabbedStackEngine(options?: Record<string, unknown>): unknown;
}

declare module '@awe/extended/AppFrame' {
  import type React from 'react';

  export interface AppFrameProps {
    readonly title?: string;
    readonly menuItems?: Array<string | { id: string; label: string; action?: () => void }> | null | false;
    readonly showMenuBar?: boolean;
    readonly showMenuBarActions?: boolean;
    readonly menuBarSlot?: React.ReactNode;
    readonly menuBarActionSlot?: React.ReactNode;
    readonly extraModals?: React.ReactNode;
  }

  export default function AppFrame(props: AppFrameProps): React.ReactElement;
}
