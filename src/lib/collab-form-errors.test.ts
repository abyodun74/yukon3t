import { describe, expect, it } from "vitest";
import { collabPostSchema } from "@/lib/validations";
import {
  collabFieldsFromIssues,
  validateCollabFormValues,
  type CollabFormValues,
} from "@/lib/collab-form-errors";

const valid: CollabFormValues = {
  title: "Language exchange",
  description: "Practising conversational Japanese and English twice a week.",
  type: "Mentorship",
  worldwide: true,
  countries: [],
  visibility: "PUBLIC",
  inviteeIds: [],
  circleIds: [],
  scheduleDays: [],
  scheduleTime: "",
};

describe("collabFieldsFromIssues", () => {
  it("maps real schema failures to field names in form order, once each", () => {
    const result = collabPostSchema.safeParse({
      title: "no",
      description: "short",
      type: "",
      worldwide: false,
      countries: [],
      visibility: "PRIVATE",
      inviteeIds: [],
      circleIds: ["not-a-cuid"],
      scheduleDays: [1],
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(collabFieldsFromIssues(result.error.issues)).toEqual([
      "title",
      "type",
      "countries",
      "inviteeIds",
      "scheduleTime",
      "description",
    ]);
  });

  it("ignores unknown and non-string paths", () => {
    expect(collabFieldsFromIssues([{ path: ["nope"] }, { path: [] }, { path: [0] }])).toEqual([]);
  });
});

describe("validateCollabFormValues", () => {
  it("accepts a valid form", () => {
    expect(validateCollabFormValues(valid)).toEqual([]);
  });
  it("flags each rule", () => {
    expect(
      validateCollabFormValues({
        ...valid,
        title: "  abc ",
        description: "x".repeat(19),
        type: "",
        worldwide: false,
        visibility: "PRIVATE",
        scheduleDays: [2],
      }),
    ).toEqual(["title", "type", "countries", "inviteeIds", "scheduleTime", "description"]);
    expect(validateCollabFormValues({ ...valid, scheduleTime: "10:00" })).toEqual(["scheduleDays"]);
  });
  it("agrees with the schema on a passing form", () => {
    expect(
      collabPostSchema.safeParse({ ...valid, scheduleDays: [], scheduleTime: undefined }).success,
    ).toBe(true);
  });
});
