const paths = {
  settings: "M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10M7 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  help: "M12 22a10 10 0 1 1 0-20 10 10 0 0 1 0 20Zm-3-13a3 3 0 1 1 4 2.8c-1 .4-1 1.4-1 2.2m0 3h.01",
  activity: "M3 17h18l-2-4V9A7 7 0 0 0 5 9v4l-2 4Zm6 3a4 4 0 0 0 6 0",
  home: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  code: "M7 6 1 12l6 6m10-12 6 6-6 6M14 3 10 21",
  upload: "M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5",
  spark: "M10 3q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9ZM19 2v6m-3-3h6",
  refresh: "M3 11a9 9 0 0 1 16-5l2 2m0-5v5h-5M21 13a9 9 0 0 1-16 5l-2-2m0 5v-5h5",
  panel: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9 4v16",
  menu: "M3 6h18M3 12h18M3 18h18",
  next: "m9 6 6 6-6 6",
  trend: "M3 4v16h18M6 15l5-6 4 3 6-7",
  book: "M12 6C9 4 6 4 2 5v14q6-2 10 0 4-2 10 0V5c-4-1-7-1-10 1v13",
  tasks: "m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5",
  experiments: "M9 3h6m-5 0v7L4 19a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2l-6-9V3M8 15h8",
  trace: "M6 9a3 3 0 1 1 0-6 3 3 0 0 1 0 6Zm12 12a3 3 0 1 1 0-6 3 3 0 0 1 0 6ZM6 9v4a5 5 0 0 0 5 5h4M14 6h7m-3-3 3 3-3 3",
  evaluation: "M4 20V13h3v7H4Zm6 0V8h3v12h-3Zm6 0V4h3v16h-3Z",
  datasets: "m12 3 9 5v8l-9 5-9-5V8l9-5Zm0 9 9-4m-9 4-9-4m9 4v9",
  search: "M10 17a7 7 0 1 1 0-14 7 7 0 0 1 0 14Zm5-2 5 5",
  target: "M21 12a9 9 0 1 1-9-9m5 9a5 5 0 1 1-5-5m0 5 8-8m0 0h-4m4 0v4",
  agent: "M5 8h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Zm7 0V4m-3 9h.01m6 0h.01M3 14H1m20 0h2",
  plus: "M12 5v14M5 12h14",
  arrow: "M4 12h15m-6-6 6 6-6 6",
  close: "m6 6 12 12M18 6 6 18",
  calendar: "M3 7h18v14H3V7Zm0 5h18M7 4v5m10-5v5",
  play: "M8 5v14l12-7L8 5Z",
} as const;

export type ConsoleIconName = keyof typeof paths;

export function ConsoleIcon({ name, size = 20 }: { name: ConsoleIconName; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
