import type React from 'react';

export interface Comment {
  id: string;
  text: string;
  rect: { x: number; y: number; width: number; height: number }; // relative to image dimensions
}

export interface GalleryItem {
  id: number;
  src: string;
  title: string;
  note: string;
  tags: string[];
  folderIds: string[];
  fileType: string;
  links: string[];
  palette?: string[];
  width: number;
  height: number;
  size: number; // in bytes
  comments: Comment[];
}

export interface Folder {
  id: string;
  name: string;
  // Fix: Changed icon type to React.ComponentType to be compatible with React.FC
  icon: React.ComponentType<{ className?: string }>;
  count?: number;
}

export interface FolderCategory {
  id:string;
  name: string;
  folders: Folder[];
  collapsible?: boolean;
}

// Fix: Redefined ContextMenuOption as a discriminated union type.
// This allows for a separator object { isSeparator: true } without requiring 'label' and 'action' properties,
// while still enforcing them for regular menu items, thus resolving type errors in App.tsx.
export type ContextMenuOption =
  | {
      label: string;
      action: () => void;
      icon?: React.ReactElement;
      shortcut?: string;
      isSeparator?: false | undefined;
      isHeader?: boolean;
      disabled?: boolean;
    }
  | {
      isSeparator: true;
    };

// --- New View Control Types ---
export type SortField = 'title' | 'id' | 'size' | 'width' | 'height';
export type SortOrder = 'asc' | 'desc';
export interface SortBy {
  field: SortField;
  order: SortOrder;
}

export type GroupBy = 'none' | 'folder' | 'fileType';

export interface ViewOptions {
  showName: boolean;
  showExtension: boolean;
  isLeftSidebarVisible: boolean;
  isRightSidebarVisible: boolean;
}