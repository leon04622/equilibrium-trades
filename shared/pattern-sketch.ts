/** Unix seconds — same units as lightweight-charts `Time`. */
export type PatternSketchPoint = { time: number; price: number };

export type PatternSketchLine = {
  a: PatternSketchPoint;
  b: PatternSketchPoint;
  /** pole = solid impulse; channel/neck = dashed structure; target = measured move */
  role?: "pole" | "channel" | "neck" | "target";
};

export type PatternSketchLevel = {
  price: number;
  label: string;
  role: "tp" | "sl" | "entry";
};

/** Geometry from the detector so the AI chart can outline the same pattern as Signals. */
export type PatternSketch = {
  lines: PatternSketchLine[];
  fill?: PatternSketchPoint[];
  /** Pivot dots (pattern touches). */
  anchors?: PatternSketchPoint[];
  label?: string;
  levels?: PatternSketchLevel[];
};
