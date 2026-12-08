/** Minimal valid create-inputs for the two collections that go through the generic `data` router. */

export function noteCard(id: string, body = "seed") {
  return {
    id,
    type: "note" as const,
    category: "life",
    title: `Card ${id}`,
    body,
    author: null,
    work: null,
    locator: null,
    phonetic: null,
    language: null,
    examples: [],
    synonyms: [],
    hasRecall: false,
    addedAt: "2026-08-01T00:00:00.000Z",
    hiddenAt: null,
    likedAt: null,
    box: null,
    lastReviewed: null,
    nextDue: null,
    reviewCount: 0,
  };
}

export const noteCards = (count: number, prefix: string) =>
  Array.from({ length: count }, (_, index) => noteCard(`${prefix}_${index}`));

export function livedEvent(id: string) {
  return {
    id,
    googleId: `g_${id}`,
    iCalUID: `u_${id}`,
    calendarId: "primary",
    title: "Concert",
    date: "2026-07-13",
    endDate: null,
    time: "09:00",
    durationMin: 120,
    allDay: false,
    recurringEventId: null,
    googleUpdated: null,
    status: "confirmed" as const,
    responseStatus: "accepted" as const,
    valueId: null,
    goalId: null,
    note: "",
    vegaEditedAt: null,
    pendingDelete: false,
    removedAt: null,
  };
}
