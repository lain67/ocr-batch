import type { Variants } from "motion/react";

/**
 * Stage choreography: children of every view enter staggered (rise + settle
 * spring) and leave in reverse order. The stage root crossfades; views wrap
 * their direct children in motion elements with these variants.
 */

export const container: Variants = {
  initial: {},
  animate: { transition: { staggerChildren: 0.06, delayChildren: 0.05 } },
  exit: { transition: { staggerChildren: 0.025, staggerDirection: -1 } },
};

export const list: Variants = {
  initial: {},
  animate: { transition: { staggerChildren: 0.035, delayChildren: 0.08 } },
  exit: { transition: { staggerChildren: 0.012, staggerDirection: -1 } },
};

export const item: Variants = {
  initial: { opacity: 0, y: 14 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { type: "spring", stiffness: 210, damping: 24 },
  },
  exit: { opacity: 0, y: -6, transition: { duration: 0.15, ease: "easeIn" } },
};

/** subtler rise for dense blocks (console, lists) */
export const itemSoft: Variants = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.3, ease: [0.22, 1, 0.36, 1] } },
  exit: { opacity: 0, y: -4, transition: { duration: 0.13, ease: "easeIn" } },
};

export const pop: Variants = {
  initial: { opacity: 0, scale: 0.72 },
  animate: {
    opacity: 1,
    scale: 1,
    transition: { delay: 0.28, type: "spring", stiffness: 260, damping: 17 },
  },
  exit: { opacity: 0, scale: 0.9, transition: { duration: 0.12, ease: "easeIn" } },
};

/** hairline that draws itself in */
export const line: Variants = {
  initial: { scaleX: 0 },
  animate: { scaleX: 1, transition: { delay: 0.32, duration: 0.45, ease: "easeOut" } },
  exit: { scaleX: 0, transition: { duration: 0.15, ease: "easeIn" } },
};

export const stageVariants = {
  initial: { opacity: 0, scale: 0.96, y: 10 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 1.03, y: -8 },
};

export const stageTransition = { duration: 0.32, ease: [0.22, 1, 0.36, 1] as const };
