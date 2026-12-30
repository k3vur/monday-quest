import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { JUICE } from "./timing";
import { burstParticles } from "./particles";

interface BurstProps {
  show: boolean;
  glyph: string;
  className?: string;
}

function Burst({ show, glyph, className }: BurstProps) {
  const [burstKey, setBurstKey] = useState(0);
  const [visible, setVisible] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!show) return;
    setBurstKey((k) => k + 1);
    setVisible(true);
    timerRef.current = setTimeout(
      () => setVisible(false),
      JUICE.burstMs + 250,
    );
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [show]);

  if (!visible) return null;
  const particles = burstParticles(JUICE.loveBurstCount);
  return (
    <span
      key={burstKey}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-20 overflow-visible"
    >
      {particles.map((p, i) => {
        const rad = (p.angle * Math.PI) / 180;
        return (
          <motion.span
            key={i}
            className={`absolute left-1/2 top-1/2 ${className ?? ""}`}
            style={{ fontSize: p.size }}
            initial={{ opacity: 1, x: 0, y: 0, scale: 0.4 }}
            animate={{
              opacity: 0,
              x: Math.cos(rad) * p.distance,
              y: -Math.abs(Math.sin(rad) * p.distance) - 24,
              scale: 1,
            }}
            transition={{
              duration: JUICE.burstMs / 1000,
              delay: p.delay / 1000,
              ease: "easeOut",
            }}
          >
            {glyph}
          </motion.span>
        );
      })}
    </span>
  );
}

export interface HeartBurstProps {
  show: boolean;
}

/** Heart particles floating up from an anchor — the love-cast celebration. */
export function HeartBurst({ show }: HeartBurstProps) {
  return <Burst show={show} glyph="♥" className="text-violet-300" />;
}

export interface SparkleBurstProps {
  show: boolean;
}

/** Sparkle particles — the pick-confirmed celebration. */
export function SparkleBurst({ show }: SparkleBurstProps) {
  return <Burst show={show} glyph="✦" className="text-violet-300" />;
}

export interface StampProps {
  text: string;
  show: boolean;
  tone?: "violet" | "red";
}

/** A rotated bordered label that scale-springs in, like the swipe stamps. */
export function Stamp({ text, show, tone = "violet" }: StampProps) {
  const toneClass =
    tone === "red"
      ? "border-red-500 bg-zinc-950/80 text-red-300"
      : "border-violet-400 bg-zinc-950/80 text-violet-300";
  return (
    <AnimatePresence>
      {show ? (
        <motion.span
          aria-hidden="true"
          className={`pointer-events-none absolute right-4 top-4 z-20 rotate-12 rounded-lg border-2 px-3 py-1 text-lg font-bold uppercase tracking-wider ${toneClass}`}
          initial={{ opacity: 0, scale: 2 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.8 }}
          transition={{ type: "spring", stiffness: 400, damping: 20 }}
        >
          {text}
        </motion.span>
      ) : null}
    </AnimatePresence>
  );
}

export interface ShakeRowProps {
  shake: boolean;
  children: ReactNode;
}

/** Runs a short horizontal shake when `shake` flips true — the nope flag. */
export function ShakeRow({ shake, children }: ShakeRowProps) {
  return (
    <motion.div
      animate={shake ? { x: [0, -8, 8, -6, 6, -3, 0] } : { x: 0 }}
      transition={{ duration: JUICE.nopeShakeMs / 1000, ease: "easeInOut" }}
    >
      {children}
    </motion.div>
  );
}

export interface PageFadeProps {
  children: ReactNode;
}

/** Quick fade/slide-in for page content on route change. */
export function PageFade({ children }: PageFadeProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: JUICE.pageFadeMs / 1000, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}
