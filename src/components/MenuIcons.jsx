/* 右键菜单用的小图标（线性 SVG，跟界面的图标风格一致） */

const S = ({ children, size = 15 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.4"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
)

export const CutIcon = () => (
  <S>
    <circle cx="4.3" cy="11.7" r="1.9" />
    <circle cx="11.7" cy="11.7" r="1.9" />
    <path d="M5.6 10.2 11.1 2.7M10.4 10.2 4.9 2.7" />
  </S>
)

export const CopyIcon = () => (
  <S>
    <rect x="5.5" y="5.5" width="8" height="8.1" rx="1.4" />
    <path d="M10.5 5.5V4c0-.8-.6-1.5-1.5-1.5H4c-.8 0-1.5.7-1.5 1.5v5.1c0 .8.7 1.4 1.5 1.4h1.5" />
  </S>
)

export const PasteIcon = () => (
  <S>
    <rect x="3.3" y="3.4" width="9.4" height="10.6" rx="1.5" />
    <path d="M6 3.4V2.8c0-.5.4-.9.9-.9h2.2c.5 0 .9.4.9.9v.6M5.5 7.3h5M5.5 9.9h3.4" />
  </S>
)

export const TrashIcon = () => (
  <S>
    <path d="M3.2 4.6h9.6M6.2 4.6V3.3c0-.4.3-.7.7-.7h2.2c.4 0 .7.3.7.7v1.3M4.4 4.6l.5 8.1c0 .5.4.9.9.9h4.4c.5 0 .9-.4.9-.9l.5-8.1M6.8 7.2v3.8M9.2 7.2v3.8" />
  </S>
)

export const LinkIcon = () => (
  <S>
    <path d="M6.6 9.4a2.7 2.7 0 0 0 3.8 0l2-2a2.7 2.7 0 0 0-3.8-3.8l-1 1" />
    <path d="M9.4 6.6a2.7 2.7 0 0 0-3.8 0l-2 2a2.7 2.7 0 0 0 3.8 3.8l1-1" />
  </S>
)

export const QuoteIcon = () => (
  <S>
    <path d="M3.4 3.6v8.8" />
    <path d="M6.4 5.2h5.4M6.4 8h4.4M6.4 10.8h5" />
  </S>
)

export const UnorderedListIcon = () => (
  <S>
    <path d="M6.4 4.2h6.4M6.4 8h6.4M6.4 11.8h6.4" />
    <circle cx="3.2" cy="4.2" r=".95" fill="currentColor" stroke="none" />
    <circle cx="3.2" cy="8" r=".95" fill="currentColor" stroke="none" />
    <circle cx="3.2" cy="11.8" r=".95" fill="currentColor" stroke="none" />
  </S>
)

export const OrderedListIcon = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
    <path d="M7 4.2h6M7 8h6M7 11.8h6" />
    <text x="1.7" y="6.1" fontSize="5.2" fill="currentColor" stroke="none" fontFamily="Arial, sans-serif">1</text>
    <text x="1.7" y="9.9" fontSize="5.2" fill="currentColor" stroke="none" fontFamily="Arial, sans-serif">2</text>
    <text x="1.7" y="13.7" fontSize="5.2" fill="currentColor" stroke="none" fontFamily="Arial, sans-serif">3</text>
  </svg>
)

export const TaskIcon = () => (
  <S>
    <rect x="2.3" y="3.3" width="4.2" height="4.2" rx="1" />
    <path d="M3.2 5.4l.9.9 1.5-1.7M8.7 5.4h4.9M2.3 10.6h3.4M8.7 10.6h4.9M2.3 13h2.4" />
  </S>
)

export const ChevronRightIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    <path d="M4.5 2.5 8 6l-3.5 3.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
