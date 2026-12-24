/**
 * Nasdaqia Tactics Online v1 — Board Renderer Barrel Export
 */

export * from './types';
export { CameraController } from './CameraController';
export { FogOverlay } from './FogOverlay';
export { WeatherShaders } from './WeatherShaders';
export { TerrainBuilder, TILE_SIZE, HIGH_GROUND_HEIGHT, RIVER_DEPTH, tileToWorld, getTileSurfaceY } from './TerrainBuilder';
export { PropsBuilder } from './PropsBuilder';
export { StandeeManager } from './StandeeManager';
export { BoardScene } from './BoardScene';
export { BoardCanvas } from './BoardCanvas';
export {
  classifyVixRegime,
  clamp,
  resolveBoardAtmosphere,
  applyBoardAtmosphereToElement,
  getTileAmbientFx,
} from './boardAtmosphere.js';
export type {
  VixAtmosphereModifier,
  BoardCssFilter,
  BoardParticlesConfig,
  BoardThemePreset,
  BoardThemesFile,
  ResolvedBoardParticles,
  ResolvedBoardAtmosphere,
  TileAmbientFxDescriptor,
  ResolveBoardAtmosphereOptions,
} from './boardAtmosphere.js';
