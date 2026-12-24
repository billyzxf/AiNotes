import React from 'react'

function Svg({ size = 16, children, ...rest }) {
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true, focusable: false, ...rest,
  }, children)
}

export function BookMarkIcon({ size = 18 }) {
  return React.createElement(Svg, { size }, [
    React.createElement('path', { key: 'a', d: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H11v17H6.5A2.5 2.5 0 0 0 4 22V5.5Z' }),
    React.createElement('path', { key: 'b', d: 'M20 5.5A2.5 2.5 0 0 0 17.5 3H13v17h4.5A2.5 2.5 0 0 1 20 22V5.5Z' }),
    React.createElement('path', { key: 'c', d: 'M7 7.5h1.5M15.5 7.5H17M7 11h1.5M15.5 11H17' }),
  ])
}

export function SearchIcon({ size = 15 }) {
  return React.createElement(Svg, { size }, [
    React.createElement('circle', { key: 'c', cx: 11, cy: 11, r: 6.5 }),
    React.createElement('path', { key: 'p', d: 'm16 16 4.5 4.5' }),
  ])
}

export function PlusIcon({ size = 15 }) {
  return React.createElement(Svg, { size }, [
    React.createElement('path', { key: 'p', d: 'M12 5v14M5 12h14' }),
  ])
}

export function RefreshIcon({ size = 15 }) {
  return React.createElement(Svg, { size }, [
    React.createElement('path', { key: 'p', d: 'M20 7v5h-5M4 17v-5h5' }),
    React.createElement('path', { key: 'q', d: 'M6.2 8.2A7 7 0 0 1 18.7 7L20 12M4 12l1.3 5A7 7 0 0 0 17.8 15.8' }),
  ])
}

export function ChevronLeftIcon({ size = 16 }) {
  return React.createElement(Svg, { size }, [
    React.createElement('path', { key: 'p', d: 'm14.5 5-7 7 7 7' }),
  ])
}

export function CloseIcon({ size = 15 }) {
  return React.createElement(Svg, { size }, [
    React.createElement('path', { key: 'p', d: 'm6 6 12 12M18 6 6 18' }),
  ])
}

export function FolderIcon({ size = 15 }) {
  return React.createElement(Svg, { size }, [
    React.createElement('path', { key: 'p', d: 'M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2.5h7.5A2.5 2.5 0 0 1 21 10v7.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-10Z' }),
  ])
}

export function NoteIcon({ size = 15 }) {
  return React.createElement(Svg, { size }, [
    React.createElement('path', { key: 'p', d: 'M6 3h8l4 4v14H6V3Z' }),
    React.createElement('path', { key: 'q', d: 'M14 3v4h4M9 12h6M9 16h4' }),
  ])
}

export function PdfIcon({ size = 15 }) {
  return React.createElement(Svg, { size }, [
    React.createElement('path', { key: 'p', d: 'M6 3h8l4 4v14H6V3Z' }),
    React.createElement('path', { key: 'q', d: 'M14 3v4h4M8.5 16.5h7M8.5 13h4' }),
  ])
}

export function GlobeIcon({ size = 15 }) {
  return React.createElement(Svg, { size }, [
    React.createElement('circle', { key: 'c', cx: 12, cy: 12, r: 8.5 }),
    React.createElement('path', { key: 'p', d: 'M3.5 12h17M12 3.5c2.3 2.3 3.5 5.2 3.5 8.5s-1.2 6.2-3.5 8.5c-2.3-2.3-3.5-5.2-3.5-8.5S9.7 5.8 12 3.5Z' }),
  ])
}

export function SparkIcon({ size = 15 }) {
  return React.createElement(Svg, { size }, [
    React.createElement('path', { key: 'p', d: 'm12 3 2.1 5.4L19.5 10.5l-5.4 2.1L12 18l-2.1-5.4L4.5 10.5l5.4-2.1L12 3Z' }),
    React.createElement('path', { key: 'q', d: 'm19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z' }),
  ])
}

export function TrashIcon({ size = 15 }) {
  return React.createElement(Svg, { size }, [
    React.createElement('path', { key: 'p', d: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5' }),
  ])
}

export function EditIcon({ size = 15 }) {
  return React.createElement(Svg, { size }, [
    React.createElement('path', { key: 'p', d: 'M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4' }),
  ])
}

export function ListIcon({ size = 15 }) {
  return React.createElement(Svg, { size }, [
    React.createElement('path', { key: 'p', d: 'M9 6h11M9 12h11M9 18h11' }),
    React.createElement('circle', { key: 'a', cx: 4.5, cy: 6, r: 1 }),
    React.createElement('circle', { key: 'b', cx: 4.5, cy: 12, r: 1 }),
    React.createElement('circle', { key: 'c', cx: 4.5, cy: 18, r: 1 }),
  ])
}

export function ArrowUpIcon({ size = 14 }) {
  return React.createElement(Svg, { size }, [
    React.createElement('path', { key: 'p', d: 'M12 19V5M6 11l6-6 6 6' }),
  ])
}
