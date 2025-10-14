import React from 'react';

const Icon: React.FC<{ children: React.ReactNode; className?: string }> = ({ className = "w-5 h-5", children }) => (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>{children}</svg>
);

export const AppIcon: React.FC<{ className?: string }> = ({ className }) => (
    <div className={`flex items-center justify-center bg-gradient-to-br from-[#F8D352] to-[#FDBF47] rounded-lg ${className}`}>
        <svg className="w-4 h-4 text-[#1a1a1a]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"></path>
        </svg>
    </div>
);

export const FilterIcon: React.FC<{ className?: string }> = ({ className }) => <Icon className={className}><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></Icon>;
export const ClearIcon: React.FC<{ className?: string }> = ({ className }) => <Icon className={className}><path d="M18 6 6 18"/><path d="m6 6 12 12"/></Icon>;

export const CutIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" x2="8.12" y1="4" y2="15.88"/><line x1="14.47" x2="20" y1="14.47" y2="20"/><line x1="8.12" x2="12" y1="8.12" y2="12"/></Icon>;
export const CopyIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></Icon>;
export const PasteIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect width="8" height="4" x="8" y="2" rx="1" ry="1"/></Icon>;
export const RenameIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/><path d="m15 5 4 4"/></Icon>;
export const DeleteIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></Icon>;
export const NewFolderIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L8.6 3.3a2 2 0 0 0-1.7-.9H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/><line x1="12" x2="12" y1="10" y2="16"/><line x1="9" x2="15" y1="13" y2="13"/></Icon>;
export const OpenIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" x2="21" y1="14" y2="3"/></Icon>;
export const CopyAddressIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.72"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.72-1.72"/></Icon>;
export const SearchIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></Icon>;
export const CloseIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></Icon>;
export const ChevronLeftIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><polyline points="15 18 9 12 15 6"></polyline></Icon>;
export const ChevronRightIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><polyline points="9 18 15 12 9 6"></polyline></Icon>;

// Lightbox Icons
export const PanIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><path d="M5 12h14m-7-7v14"/></Icon>;
export const SelectIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><path d="M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM15 15h6v6h-6z"/></Icon>;
export const ZoomInIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><circle cx="11" cy="11" r="8"/><line x1="21" x2="16.65" y1="21" y2="16.65"/><line x1="11" x2="11" y1="8" y2="14"/><line x1="8" x2="14" y1="11" y2="11"/></Icon>;
export const ZoomOutIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><circle cx="11" cy="11" r="8"/><line x1="21" x2="16.65" y1="21" y2="16.65"/><line x1="8" x2="14" y1="11" y2="11"/></Icon>;
export const CommentIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></Icon>;
export const CropIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><path d="M6.13 1L6 16a2 2 0 0 0 2 2h15"/><path d="M1 6.13L16 6a2 2 0 0 1 2 2v15"/></Icon>;

// Shape Icons
export const ShapeHorizontalIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><rect x="3" y="9" width="18" height="6" rx="1" /></Icon>;
export const ShapeVerticalIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><rect x="9" y="3" width="6" height="18" rx="1" /></Icon>;
export const ShapeSquareIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><rect x="5" y="5" width="14" height="14" rx="1" /></Icon>;

// View Options Icons
export const ViewGridIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/></Icon>;
export const CheckIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><polyline points="20 6 9 17 4 12"/></Icon>;
export const SortAscIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><path d="m3 16 4 4 4-4M7 20V4M11 4h10M11 8h7M11 12h4"/></Icon>;
export const GroupByIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><rect width="8" height="8" x="3" y="3" rx="1"/><rect width="8" height="8" x="3" y="13" rx="1"/><path d="M13 16h8v-2h-8v2ZM13 6h8V4h-8v2Z"/></Icon>;
export const TextFieldsIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><path d="M13 4H4v16h9m-3-6h6M9 4H4v16h5m8-16v16"/></Icon>;
export const ExtensionIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/></Icon>;
export const ViewSidebarIcon: React.FC<{ className?: string }> = (props) => <Icon {...props}><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/></Icon>;