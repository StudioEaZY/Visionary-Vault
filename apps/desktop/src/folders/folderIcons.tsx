import React from 'react';
import {
  Archive,
  Bookmark,
  Box,
  Boxes,
  Briefcase,
  Camera,
  Code2,
  FileText,
  Film,
  FlaskConical,
  Folder,
  FolderOpen,
  Gamepad2,
  GraduationCap,
  Heart,
  Home,
  Image,
  Layers,
  Map,
  MessageSquare,
  Music,
  Package,
  Palette,
  PenTool,
  Plane,
  Rocket,
  Settings,
  Tag,
  type LucideIcon,
} from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  folder: Folder,
  'folder-open': FolderOpen,
  archive: Archive,
  bookmark: Bookmark,
  box: Box,
  boxes: Boxes,
  briefcase: Briefcase,
  camera: Camera,
  code: Code2,
  'file-text': FileText,
  film: Film,
  flask: FlaskConical,
  gamepad: Gamepad2,
  'graduation-cap': GraduationCap,
  heart: Heart,
  home: Home,
  image: Image,
  layers: Layers,
  map: Map,
  'message-square': MessageSquare,
  music: Music,
  package: Package,
  palette: Palette,
  'pen-tool': PenTool,
  plane: Plane,
  rocket: Rocket,
  settings: Settings,
  tag: Tag,
};

export const FOLDER_ICON_CHOICES: string[] = Object.keys(ICONS);

function normalizeFolderIconName(value: string | null | undefined): string {
  const name = (value ?? '').trim().toLowerCase().replace(/_/g, '-');
  return name && ICONS[name] ? name : 'folder';
}

export const FolderIcon: React.FC<{
  name?: string | null;
  size?: number;
  color?: string;
  style?: React.CSSProperties;
}> = ({ name, size = 13, color, style }) => {
  const Icon = ICONS[normalizeFolderIconName(name)];
  return <Icon size={size} color={color} style={{ flexShrink: 0, ...style }} />;
};
