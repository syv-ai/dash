import type { ComponentType } from 'react';
import type { SceneName } from '../releaseNotes';
import { GenericScene } from './GenericScene';
import { KeyboardScene } from './KeyboardScene';
import { OrchestratorScene } from './OrchestratorScene';

/** One drawing per name a note's `scene:` may give (`SCENES`). */
const SCENE_VIEWS: Record<SceneName, ComponentType> = {
  keyboard: KeyboardScene,
  orchestrator: OrchestratorScene,
};

/** The What's-new hero's drawing: the note's scene, else its version in a ring. */
export function WhatsNewScene({ scene, version }: { scene?: SceneName; version: string }) {
  const Scene = scene && SCENE_VIEWS[scene];
  return Scene ? <Scene /> : <GenericScene version={version} />;
}
