import { describe, expect, it } from "vitest";
import { COURSE_LESSONS, COURSE_MODULES, courseLessonById } from "./course-curriculum";

describe("course curriculum", () => {
  it("has unique lesson ids referenced by modules", () => {
    const ids = COURSE_LESSONS.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const mod of COURSE_MODULES) {
      expect(mod.lessonIds.length).toBeGreaterThan(0);
      for (const id of mod.lessonIds) {
        expect(courseLessonById(id), id).toBeTruthy();
      }
    }
  });

  it("starts with the free platform walkthrough", () => {
    expect(COURSE_MODULES[0]?.id).toBe("start-here");
    expect(COURSE_MODULES[0]?.lessonIds[0]).toBe("walkthrough");
    expect(courseLessonById("walkthrough")?.videoPath).toBe("/videos/platform-walkthrough.mp4");
  });

  it("keeps legacy progress ids 1–18", () => {
    for (let n = 1; n <= 18; n++) {
      expect(courseLessonById(String(n))?.title).toBeTruthy();
    }
  });
});
