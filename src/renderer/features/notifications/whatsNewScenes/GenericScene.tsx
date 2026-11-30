/** The version in a ring drawing itself: a release whose notes name no scene. */
export function GenericScene({ version }: { version: string }) {
  return (
    <svg viewBox="0 0 640 156" aria-hidden="true" className="block h-auto w-full">
      <circle className="scene-orbit-faint" cx={320} cy={78} r={46} />
      <circle
        className="scene-orbit"
        pathLength={1}
        cx={320}
        cy={78}
        r={46}
        transform="rotate(-90 320 78)"
      />
      <text className="scene-version" x={320} y={84}>
        {version}
      </text>
    </svg>
  );
}
