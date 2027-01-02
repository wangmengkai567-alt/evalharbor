/** Decorative coastline in the dashboard masthead. */
export function Harbor() {
  return (
    <svg className="harbor" viewBox="0 0 840 180" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="#afd6ff" /><stop offset=".72" stopColor="#edf7ff" />
        </linearGradient>
        <linearGradient id="water" x2="0" y2="1">
          <stop stopColor="#85c9fa" /><stop offset="1" stopColor="#3979e5" />
        </linearGradient>
        <linearGradient id="mist">
          <stop stopColor="#edf4ff" /><stop offset=".42" stopColor="#edf4ff" stopOpacity=".24" />
          <stop offset=".75" stopColor="#edf4ff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="beam">
          <stop stopColor="#fffde6" stopOpacity="0" /><stop offset="1" stopColor="#fffde6" />
        </linearGradient>
        <linearGradient id="sunlight">
          <stop stopColor="white" /><stop offset=".54" stopColor="#fffdf0" />
          <stop offset=".55" stopColor="#bad7ff" /><stop offset="1" stopColor="#739cf4" />
        </linearGradient>
        <path id="pine" d="m0 0-3-1 1-5-4 1 3-7-2 1 4-10-1 1 3-9 3 11-1-1 3 9-2-1 4 8-5-1 1 4Z" />
        <path id="bird" d="M0 0q7-1 10 5 1-6 9-9-6 4-8 11Z" />
      </defs>
      <path fill="url(#sky)" d="M0 0h840v180H0z" />
      <circle cx="555" cy="71" r="48" fill="#fffdf0" opacity=".85" />
      <g fill="#fff" opacity=".72">
        <path d="M84 69h347l-56-6q-13-12-37-8-14-24-50-15-34-44-96-19l-81 13Z" />
        <path d="M454 51h106l-29-3q-8-6-20-4-14-13-34 3ZM698 69h142V25q-46-3-66 25-30-4-47 13Z" />
        <path d="m310 79 119-3 28 3zm226 6 102-2-11 2zM663 30l93-3-14 3Z" />
      </g>
      <path fill="#b2d5fa" d="M0 118 206 73l63 11 33-7 65 26 42-8 24 4 48 15 38-7 36 2 73-22 42 5 29-6 33 3 89-29 19 1v68H0Z" />
      <path fill="#8fbef3" d="m0 100 178-18 75 13 45-4 39 14 24 1 54 17 45-6 29 2 29 8 62-15 74-6 72-9 56-18 21 2 37-9v67H0Z" />
      <path fill="#639fe7" d="m0 81 226 17 36 14 38 4 38 13h311l57-13 49-10 31-11 21-1 33-11v53H0Z" />
      <path fill="url(#water)" d="M0 128h840v52H0z" />
      <g fill="#e1f7ff">
        <path d="M0 129h606l-148 2zm540 4-36 2 91-1zm-34 6 62-2 23 2zm26 3 32-1 8 1zm-35 6 54-3 19 1zm32 5 42-3h18zm-35 7 43-3 19 1zm51 4 54-2-18 2z" />
        <path d="M216 141h127l-49 2zm109 9 83-3-14 2zm97-12h55l-31 1zm-76 34 120-5-53 4zm112-16 49-1-4 1zm-287 4 140-3-52 3z" />
      </g>
      <g className="harbor-boat">
        <path fill="#3969be" d="M389 142h41l-6 5h-28Z" />
        <path fill="#fff" d="M410 102v37h-17Zm3 8 15 29-15-2Z" />
        <path fill="#cfe4ff" d="M410 105v34h-9Z" />
        <path stroke="#ebfaff" strokeWidth="1.5" d="M367 147h71m-50 3h28" />
      </g>
      <g fill="#3766ad">
        <use href="#bird" transform="translate(450 38) rotate(12)" />
        <use href="#bird" transform="translate(482 55) scale(.7)" />
        <use href="#bird" transform="translate(420 51) scale(.55)" />
        <use href="#bird" transform="translate(730 37) scale(.85) rotate(-7)" />
      </g>
      <path fill="#396bc6" d="m548 143 22-12 16-2 13-13 29-6 12-7 38 2 43 17 29 7 34 2 56-22v48Z" />
      <g fill="#2452ac">
        <use href="#pine" transform="translate(609 116) scale(.6)" />
        <use href="#pine" x="696" y="120" />
        <use href="#pine" transform="translate(710 124) scale(1.5)" />
        <use href="#pine" transform="translate(723 126) scale(.8)" />
      </g>
      <path fill="#fafcff" d="M664 95h25v19h-25z" />
      <path fill="#89b2f0" d="M677 95h12v19h-12z" />
      <path fill="#204793" d="M660 97l8-10h16l9 10zm10 5h4v9h-4zm11 0h4v6h-4z" />
      <path fill="url(#sunlight)" d="m631 112 9-73h20l10 73Z" />
      <path fill="#3369ed" d="M638 56h25l2 14h-29Zm-4 30h33l2 14h-37Z" />
      <path fill="#214eaf" d="M651 56h12l2 14h-13Zm2 30h14l2 14h-15Z" />
      <path fill="#173f89" d="M634 36h32v4h-32zm6-13h20v13h-20zm-4 0 14-10 14 10Zm12 23h4v6h-4zm0 29h4v7h-4z" />
      <path fill="#fff6bb" d="M642 25h16v10h-16Z" />
      <path className="harbor-beam" fill="url(#beam)" d="m646 29-209 11V10Z" />
      <path fill="none" stroke="#173f89" strokeWidth="1.4" d="M650 16V8m-15 28v-6h30v6m-19 0V23m8 0v13" />
      <path fill="#3062bf" d="M546 144l39-14 24-11 23-8 28-3 38 6 27 11 57 17v13Z" />
      <path fill="#1d4999" d="m539 144 22-9 20-2 19-10 29-8 16 4 21-9 34 8 42 6 42 16 56-14v29Z" />
      <path fill="#5d94ed" d="m548 140 37-9 14-10 28-7 13 1-25 6-15 12-41 8Zm59-5 27-12 13 1-23 5Zm45-17 14-8 12 3-10 1Z" />
      <path fill="#bee8ff" d="m512 145 90-4 124 5-146 1zm107 7 100-4-10 3z" />
      <path fill="#2456af" d="m520 180 72-9 76-8 54-17 25-3 31-25 62-22v84Z" />
      <g fill="#143e8c">
        <use href="#pine" transform="translate(766 136) scale(1.2)" />
        <use href="#pine" transform="translate(783 128) scale(1.7)" />
        <use href="#pine" transform="translate(800 118) scale(1.25)" />
        <use href="#pine" transform="translate(817 113) scale(2.2)" />
        <use href="#pine" transform="translate(837 121) scale(1.7)" />
        <path d="m564 180 122-13 52-18 41-23 61-25v79Z" />
      </g>
      <path fill="url(#mist)" d="M0 0h840v180H0z" />
    </svg>
  );
}
