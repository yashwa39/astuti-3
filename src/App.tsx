/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import {
  Config,
  DEFAULT_CONFIG,
  RENDER_SETTINGS,
  STAGES,
  StageId,
} from './engine/config';
import { AmbientBouquetAudio } from './engine/ambientAudio';
import { BouquetScene, buildBouquetScene } from './engine/geometry';
import { smoothstep } from './engine/math';
import { InteractiveBurst, SoftwarePointRenderer } from './engine/render';
import { CodePanel } from './components/CodePanel';
import { StudioControls } from './components/StudioControls';

const PREVIEW_TIME = 21.6;

export default function App() {
  const [config, setConfig] = useState<Config>(DEFAULT_CONFIG);
  const [stage, setStage] = useState<StageId>('full_film');
  const [time, setTime] = useState<number>(0.0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [hasStartedOnce, setHasStartedOnce] = useState<boolean>(false);
  const [muted, setMuted] = useState<boolean>(false);
  const [fontsLoaded, setFontsLoaded] = useState<boolean>(false);

  // Interactive camera & physics state (smooth hover spotlight, drag inertia, zoom, tap bursts)
  const orbitRef = useRef({
    yaw: 0,
    pitch: 0.12,
    velYaw: 0,
    velPitch: 0,
    dragging: false,
    movedDist: 0,
    lastX: 0,
    lastY: 0,
    zoom: 1.0,
    targetZoom: 1.0,
    pointerX: 0,
    pointerY: 0,
    targetPointerX: 0,
    targetPointerY: 0,
    swayImpulse: 0,
    swayVel: 0,
  });

  const burstsRef = useRef<InteractiveBurst[]>([]);
  const continuousTimeRef = useRef<number>(0.0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<AmbientBouquetAudio | null>(null);
  const rendererRef = useRef<SoftwarePointRenderer | null>(null);
  const timeRef = useRef<number>(0.0);
  const playingRef = useRef<boolean>(false);
  const previewRef = useRef<boolean>(true);
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number>(0);

  const stageDef = useMemo(
    () => STAGES.find((s) => s.id === stage) ?? STAGES[4],
    [stage]
  );

  // Initialize and dispose gentle procedural soundtrack
  useEffect(() => {
    const audio = new AmbientBouquetAudio();
    audioRef.current = audio;
    return () => {
      audio.dispose();
      audioRef.current = null;
    };
  }, []);

  // Wait for Cormorant Garamond so text sparkle glyph sampling is razor-sharp
  useEffect(() => {
    let active = true;
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (active) setFontsLoaded(true);
      });
    } else {
      setFontsLoaded(true);
    }
    return () => {
      active = false;
    };
  }, []);

  // Deterministic bouquet scene rebuilt cleanly when fonts load or message changes
  const scene: BouquetScene = useMemo(() => {
    return buildBouquetScene(config.seed, config.message, config.name);
  }, [fontsLoaded, config.seed, config.message, config.name]);

  useEffect(() => {
    playingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    audioRef.current?.setMuted(muted);
  }, [muted]);

  const getRenderer = useCallback(() => {
    if (!rendererRef.current) {
      rendererRef.current = new SoftwarePointRenderer(
        RENDER_SETTINGS.WIDTH,
        RENDER_SETTINGS.HEIGHT
      );
    }
    return rendererRef.current;
  }, []);

  const drawFrame = useCallback(
    (t: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const renderer = getRenderer();
      const o = orbitRef.current;
      renderer.render(ctx, canvas.width, canvas.height, scene, {
        enableBloom: true,
        enableDotTexture: true,
        orbitYaw: o.yaw,
        orbitPitch: o.pitch,
        stage,
        time: t,
        continuousTime: continuousTimeRef.current,
        pointerX: o.pointerX,
        pointerY: o.pointerY,
        zoom: o.zoom,
        swayImpulse: o.swayImpulse,
        bursts: burstsRef.current,
      });
    },
    [scene, stage, getRenderer]
  );

  const startAudio = useCallback(
    (restart = false) => {
      const audio = audioRef.current;
      if (!audio) return;
      audio.setMuted(muted);
      if (restart) {
        audio.restart();
      } else {
        audio.start();
      }
    },
    [muted]
  );

  const pauseAudio = useCallback(() => {
    audioRef.current?.pause();
  }, []);

  // Main continuous animation loop (keeps breathing, swaying, petals & sparkles alive)
  useEffect(() => {
    lastFrameRef.current = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.06, (now - lastFrameRef.current) / 1000);
      lastFrameRef.current = now;
      continuousTimeRef.current += dt;

      const o = orbitRef.current;
      o.pointerX += (o.targetPointerX - o.pointerX) * Math.min(1, dt * 6.0);
      o.pointerY += (o.targetPointerY - o.pointerY) * Math.min(1, dt * 6.0);
      o.zoom += (o.targetZoom - o.zoom) * Math.min(1, dt * 8.0);

      if (!o.dragging) {
        o.yaw += o.velYaw * dt;
        o.pitch = Math.max(-0.85, Math.min(0.85, o.pitch + o.velPitch * dt));
        const damp = Math.exp(-dt * 4.5);
        o.velYaw *= damp;
        o.velPitch *= damp;
      }

      const springK = 28;
      const dampC = 5.5;
      const acc = -springK * o.swayImpulse - dampC * o.swayVel;
      o.swayVel += acc * dt;
      o.swayImpulse += o.swayVel * dt;

      if (burstsRef.current.length > 0) {
        const ct = continuousTimeRef.current;
        burstsRef.current = burstsRef.current.filter((b) => ct - b.bornAt < b.life);
      }

      if (playingRef.current) {
        const nextT = timeRef.current + dt;
        if (nextT >= stageDef.duration) {
          timeRef.current = stageDef.duration;
          setTime(stageDef.duration);
          setIsPlaying(false);
          playingRef.current = false;
        } else {
          timeRef.current = nextT;
          setTime(nextT);
        }
      }

      drawFrame(previewRef.current ? PREVIEW_TIME : timeRef.current);
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, [drawFrame, stageDef.duration]);

  const handleStageChange = (next: StageId) => {
    const def = STAGES.find((s) => s.id === next) ?? STAGES[4];
    setStage(next);
    setHasStartedOnce(true);
    timeRef.current = def.defaultTime;
    setTime(def.defaultTime);
    if (next === 'single_lily') {
      setIsPlaying(false);
      pauseAudio();
    } else {
      setIsPlaying(true);
      startAudio(false);
    }
  };

  const handleTogglePlay = () => {
    if (!hasStartedOnce) {
      setHasStartedOnce(true);
      timeRef.current = 0;
      setTime(0);
      setIsPlaying(true);
      startAudio(true);
      return;
    }

    if (isPlaying) {
      setIsPlaying(false);
      pauseAudio();
    } else {
      if (timeRef.current >= stageDef.duration - 0.1) {
        timeRef.current = 0;
        setTime(0);
        startAudio(true);
      } else {
        startAudio(false);
      }
      setIsPlaying(true);
    }
  };

  const handleRestart = () => {
    setHasStartedOnce(true);
    const startT = stage === 'particles_text' ? 16.5 : 0;
    timeRef.current = startT;
    setTime(startT);
    setIsPlaying(true);
    startAudio(true);
  };

  const handleSeek = (t: number) => {
    setHasStartedOnce(true);
    timeRef.current = t;
    setTime(t);
    drawFrame(t);
  };

  const handleResetOrbit = () => {
    const o = orbitRef.current;
    o.yaw = 0;
    o.pitch = 0.12;
    o.velYaw = 0;
    o.velPitch = 0;
    o.targetZoom = 1.0;
    o.swayImpulse = 0;
    o.swayVel = 0;
  };

  const spawnSparkleBurst = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - ((clientY - rect.top) / rect.height) * 2;
    const worldX = nx * 2.1;
    const worldY = ny * 2.5 + 0.25;
    const ct = continuousTimeRef.current;
    const count = 42;
    const next: InteractiveBurst[] = [];
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const spd = 0.65 + Math.random() * 1.45;
      const isGold = Math.random() > 0.35;
      next.push({
        origin: [worldX, worldY, 0.35 + (Math.random() - 0.5) * 0.4],
        vel: [
          Math.cos(ang) * spd,
          Math.sin(ang) * spd + 0.45,
          (Math.random() - 0.5) * 0.9,
        ],
        bornAt: ct,
        life: 1.3 + Math.random() * 0.9,
        color: isGold ? [1.0, 0.85, 0.48] : [0.98, 0.72, 0.82],
        size: 1.25 + Math.random() * 1.0,
        phase: Math.random() * Math.PI * 2,
      });
    }
    burstsRef.current = [...burstsRef.current.slice(-140), ...next];
    orbitRef.current.swayVel += (nx >= 0 ? 1 : -1) * 2.8;
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const o = orbitRef.current;
    o.dragging = true;
    o.movedDist = 0;
    o.lastX = e.clientX;
    o.lastY = e.clientY;
    o.velYaw = 0;
    o.velPitch = 0;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const o = orbitRef.current;
    if (canvas) {
      const rect = canvas.getBoundingClientRect();
      o.targetPointerX = Math.max(
        -1,
        Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1)
      );
      o.targetPointerY = Math.max(
        -1,
        Math.min(1, ((e.clientY - rect.top) / rect.height) * 2 - 1)
      );
    }
    if (!o.dragging) return;
    const dx = e.clientX - o.lastX;
    const dy = e.clientY - o.lastY;
    o.movedDist += Math.hypot(dx, dy);
    o.lastX = e.clientX;
    o.lastY = e.clientY;
    o.yaw += dx * 0.009;
    o.pitch = Math.max(-0.85, Math.min(0.85, o.pitch + dy * 0.008));
    o.velYaw = dx * 0.12;
    o.velPitch = dy * 0.08;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const o = orbitRef.current;
    if (o.dragging && o.movedDist < 6) {
      spawnSparkleBurst(e.clientX, e.clientY);
    }
    o.dragging = false;
  };

  const handlePointerLeave = () => {
    orbitRef.current.dragging = false;
    orbitRef.current.targetPointerX = 0;
    orbitRef.current.targetPointerY = 0;
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const o = orbitRef.current;
      o.targetZoom = Math.max(0.72, Math.min(1.65, o.targetZoom - e.deltaY * 0.0012));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  const showCodePanel = stage === 'full_film';
  const displayCanvasHint = !hasStartedOnce && stage === 'full_film' && time < 0.05;
  const activeTime = displayCanvasHint ? PREVIEW_TIME : time;
  const endNoteOpacity =
    stage === 'full_film' || stage === 'particles_text'
      ? smoothstep(22.3, 23.6, activeTime)
      : 0;

  useEffect(() => {
    previewRef.current = displayCanvasHint;
    if (displayCanvasHint) {
      drawFrame(PREVIEW_TIME);
    }
  }, [displayCanvasHint, drawFrame]);

  return (
    <div className="flex min-h-screen w-full flex-col bg-[#050507] text-[#f4f1ea] lg:h-screen lg:flex-row lg:overflow-hidden">
      {/* Center Stage: Portrait 9:16 Cinema Frame */}
      <main className="relative flex flex-1 flex-col items-center justify-center p-4 sm:p-6 lg:p-8">
        <div
          className="relative flex w-full max-w-[430px] flex-col overflow-hidden rounded-[12px] border border-white/[0.11] bg-[#040406] shadow-[0_32px_90px_-24px_rgba(0,0,0,0.95)]"
          style={{ aspectRatio: '9 / 16', maxHeight: 'calc(100vh - 48px)' }}
        >
          {/* Top 75% (or full when code panel hidden): Pure-math point-cloud bouquet canvas */}
          <div
            className={`relative w-full overflow-hidden ${
              showCodePanel ? 'h-[75%]' : 'h-full'
            }`}
          >
            <canvas
              ref={canvasRef}
              width={540}
              height={672}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onPointerLeave={handlePointerLeave}
              className="h-full w-full cursor-grab object-cover active:cursor-grabbing touch-none"
              aria-label="Interactive point-cloud lily bouquet canvas — drag to orbit, click for sparkles, scroll to zoom"
            />

            {/* Subtle opening Start overlay before first play (lets the bouquet breathe underneath) */}
            {displayCanvasHint && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-end bg-gradient-to-t from-black/65 via-transparent to-transparent pb-8">
                <button
                  type="button"
                  onClick={handleRestart}
                  className="pointer-events-auto flex cursor-pointer items-center gap-2.5 rounded-full bg-[#e5be6e] px-6 py-2.5 text-[13.5px] font-semibold text-[#11100d] shadow-lg transition-transform hover:scale-[1.03] hover:bg-[#f0d292] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5be6e]"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>Start Animation &amp; Sound</span>
                </button>
              </div>
            )}

            {/* Quiet interaction hint */}
            {!displayCanvasHint && (
              <div className="pointer-events-none absolute right-3 top-3 font-mono-code text-[10px] text-white/40">
                Drag · Tap · Scroll
              </div>
            )}

            {/* Ending note overlay on non-code stages */}
            {!showCodePanel && endNoteOpacity > 0.01 && (
              <div
                className="pointer-events-none absolute inset-x-0 bottom-8 flex items-center justify-center px-6 text-center"
                style={{ opacity: endNoteOpacity }}
              >
                <p className="font-display text-3xl italic font-medium tracking-wide text-[#f6e3b8] drop-shadow-[0_2px_18px_rgba(229,190,110,0.45)]">
                  {config.signature || 'Happy New Year, Mommy'}
                </p>
              </div>
            )}
          </div>

          {/* Bottom 25%: Live synced Python source code panel fading into the New Year wish */}
          {showCodePanel && (
            <div className="relative h-[25%] w-full bg-[#040406]">
              <CodePanel config={config} time={activeTime} />
              {endNoteOpacity > 0.01 && (
                <div
                  className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center"
                  style={{ opacity: endNoteOpacity }}
                >
                  <p className="font-display text-[30px] italic font-medium tracking-wide text-[#f6e3b8] drop-shadow-[0_2px_20px_rgba(229,190,110,0.45)]">
                    {config.signature || 'Happy New Year, Mommy'}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Right Studio Inspector Panel */}
      <StudioControls
        config={config}
        onConfigChange={setConfig}
        stage={stage}
        onStageChange={handleStageChange}
        time={activeTime}
        duration={stageDef.duration}
        isPlaying={isPlaying}
        onTogglePlay={handleTogglePlay}
        onRestart={handleRestart}
        onSeek={handleSeek}
        muted={muted}
        onToggleMute={() => setMuted((m) => !m)}
        onResetOrbit={handleResetOrbit}
      />
    </div>
  );
}
