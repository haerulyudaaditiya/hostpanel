import { m, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";

const AOS_EASE = [0.22, 1, 0.36, 1] as const;

interface RevealProps {
  children: ReactNode;
  className?: string;
  delay?: number;
  y?: number;
  duration?: number;
}

export function Reveal({
  children,
  className,
  delay = 0,
  y = 18,
  duration = 0.52,
}: RevealProps) {
  const reduceMotion = useReducedMotion();

  return (
    <m.div
      initial={reduceMotion ? false : { opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: "some", margin: "0px 0px -15% 0px" }}
      transition={reduceMotion ? { duration: 0 } : { duration, delay, ease: AOS_EASE }}
      className={className}
    >
      {children}
    </m.div>
  );
}
