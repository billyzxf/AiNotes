export const FolderIcon = ({ open }) => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
    {open ? (
      <path d="M1.8 12.5V4.2c0-.5.4-.9.9-.9h3.2l1.3 1.5h5.1c.5 0 .9.4.9.9v1" strokeLinejoin="round" />
    ) : (
      <path d="M1.8 12V3.9c0-.5.4-.9.9-.9h3.1L7 4.5h6.2c.5 0 .9.4.9.9V12c0 .5-.4.9-.9.9H2.7c-.5 0-.9-.4-.9-.9Z" />
    )}
    {open && <path d="M1.8 12.5 3.4 6.6h11l-1.6 5.9c-.1.3-.4.5-.8.5H2.6c-.5 0-.9-.4-.8-.5Z" strokeLinejoin="round" />}
  </svg>
)

export const FileIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
    <path d="M3.6 1.9h5.2l3.6 3.6v8.6c0 .4-.3.7-.7.7H3.6a.7.7 0 0 1-.7-.7V2.6c0-.4.3-.7.7-.7Z" strokeLinejoin="round" />
    <path d="M8.7 2v3.6h3.6M5.3 8.4h5.4M5.3 11h3.8" strokeLinecap="round" />
  </svg>
)

export const ChevronIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
    <path d="M4.5 2.5 8 6l-3.5 3.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export const PlusIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6">
    <path d="M7 2.6v8.8M2.6 7h8.8" strokeLinecap="round" />
  </svg>
)

export const FolderPlusIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
    <path d="M1.8 12V3.9c0-.5.4-.9.9-.9h3.1L7 4.5h6.2c.5 0 .9.4.9.9V12c0 .5-.4.9-.9.9H2.7c-.5 0-.9-.4-.9-.9Z" strokeLinejoin="round" />
    <path d="M8 7.2v3.4M6.3 8.9h3.4" strokeLinecap="round" />
  </svg>
)

export const SearchIcon = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
    <circle cx="7" cy="7" r="4.3" />
    <path d="m10.4 10.4 3 3" strokeLinecap="round" />
  </svg>
)

export const BookIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
    <path d="M2.5 3.2c1.6-.6 3.4-.6 5.5.4 2.1-1 3.9-1 5.5-.4v9.3c-1.6-.6-3.4-.6-5.5.4-2.1-1-3.9-1-5.5-.4V3.2Z" strokeLinejoin="round" />
    <path d="M8 3.6v9.3" />
  </svg>
)

/* 会话历史：带回转箭头的时钟 */
export const HistoryIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
    <path d="M2.4 8a5.6 5.6 0 1 0 1.7-4" strokeLinecap="round" />
    <path d="M2.2 2.4v2.8h2.8" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M8 4.9V8l2.1 1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export const PanelIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
    <rect x="2" y="3" width="12" height="10" rx="1.4" />
    <path d="M10.2 3v10" />
  </svg>
)

export const SidebarIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
    <rect x="2" y="3" width="12" height="10" rx="1.4" />
    <path d="M5.8 3v10" />
  </svg>
)

/* 编辑模式切换：眼睛 = 所见即所得（实时渲染），尖括号斜杠 = Markdown 源码 */
export const PreviewModeIcon = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
    <path d="M1.6 8s2.3-4.2 6.4-4.2S14.4 8 14.4 8s-2.3 4.2-6.4 4.2S1.6 8 1.6 8Z" strokeLinejoin="round" />
    <circle cx="8" cy="8" r="2.1" />
  </svg>
)

export const SourceModeIcon = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
    <path d="M5.6 4.4 2.2 8l3.4 3.6M10.4 4.4 13.8 8l-3.4 3.6M9.1 3.2 6.9 12.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export const DocIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
    <path d="M3.6 1.9h5.2l3.6 3.6v8.6c0 .4-.3.7-.7.7H3.6a.7.7 0 0 1-.7-.7V2.6c0-.4.3-.7.7-.7Z" strokeLinejoin="round" />
  </svg>
)

/* 浏览：地球图标 */
export const GlobeIcon = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
    <circle cx="8" cy="8" r="5.8" />
    <path d="M2.4 8h11.2M8 2.2c1.6 1.7 2.4 3.7 2.4 5.8S9.6 12.1 8 13.8C6.4 12.1 5.6 10.1 5.6 8S6.4 3.9 8 2.2Z" />
  </svg>
)

export const ArrowLeftIcon = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9.8 3.4 5.2 8l4.6 4.6" />
  </svg>
)

export const ArrowRightIcon = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6.2 3.4 10.8 8l-4.6 4.6" />
  </svg>
)

export const ReloadIcon = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M13.2 8a5.2 5.2 0 1 1-1.5-3.6" />
    <path d="M13.4 2.4v2.8h-2.8" />
  </svg>
)

export const StopIcon = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
    <rect x="3.8" y="3.8" width="8.4" height="8.4" rx="1.4" />
  </svg>
)

export const CloseIcon = ({ size = 12 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
)

export const StarIcon = ({ size = 14, filled = false }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 2.1 9.8 5.9l4.1.5-3 2.9.8 4.1L8 11.4l-3.7 2 .8-4.1-3-2.9 4.1-.5L8 2.1Z" />
  </svg>
)

export const DownloadIcon = ({ size = 13 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 2.4v7.2M5 6.8 8 9.8l3-3M2.8 12.4h10.4" />
  </svg>
)

/* 消息头里的用户头像：人形轮廓 */
export const UserIcon = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="8" cy="5.4" r="2.5" />
    <path d="M3 13.4c.5-2.4 2.5-3.8 5-3.8s4.5 1.4 5 3.8" />
  </svg>
)

export const SettingsIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
    <circle cx="8" cy="8" r="2.1" />
    <path d="M8 1.9v1.4M8 12.7v1.4M1.9 8h1.4M12.7 8h1.4M3.7 3.7l1 1M11.3 11.3l1 1M12.3 3.7l-1 1M4.7 11.3l-1 1" strokeLinecap="round" />
  </svg>
)

export const ThemeIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
    <path d="M8 2.1a5.9 5.9 0 1 0 0 11.8c.9 0 1.5-.6 1.5-1.4 0-.4-.15-.7-.4-1-.24-.28-.38-.55-.38-.9 0-.8.66-1.45 1.48-1.45h1.15c1.3 0 2.35-1.02 2.35-2.3C13.7 4.2 11.1 2.1 8 2.1Z" strokeLinejoin="round" />
    <circle cx="5.2" cy="7.4" r=".78" fill="currentColor" stroke="none" />
    <circle cx="7.4" cy="4.9" r=".78" fill="currentColor" stroke="none" />
    <circle cx="10.4" cy="5.4" r=".78" fill="currentColor" stroke="none" />
  </svg>
)
