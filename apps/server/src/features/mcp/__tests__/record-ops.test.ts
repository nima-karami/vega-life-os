import { createSchemasByCollection } from "@vega/shared";
import { describe, expect, it } from "vitest";
import { planRenameCardCategory } from "../ops/card-category-ops";
import { createLoadedCollection, type LoadedDataset } from "../ops/dataset-loader";
import {
  listRequiredCollections,
  planCreateRecord,
  planDeleteRecord,
  planUpdateRecord,
} from "../ops/record-ops";
import { computeZonedClock } from "../zoned-clock";

const clock = computeZonedClock("America/Toronto", Date.parse("2026-11-20T18:00:00Z"));
const STORED = { updatedAt: "2026-07-07T00:00:00.000Z", fieldUpdatedAt: {} };

// Partial fixtures: each test only carries the fields the planner under test reads.
const loadRows = (rows: Record<string, unknown>[]) =>
  createLoadedCollection<never>(
    rows.map((row) => ({ row: { ...row, ...STORED } as never, updateTime: `@${row.id}` })),
  );

const prefs = {
  id: "feed",
  mode: "mix",
  types: [],
  categories: [],
  view: "rows",
  migratedAt: "2026-06-01T00:00:00.000Z",
};

const expectToolError = (run: () => unknown, code: string, message?: string) =>
  expect(run).toThrow(
    expect.objectContaining({
      code,
      ...(message ? { message: expect.stringContaining(message) } : {}),
    }),
  );

describe("generic create", () => {
  it("refuses a read-only collection, naming the writable set", () => {
    expectToolError(
      () => planCreateRecord({}, { collection: "calendarEvents", record: {} }, clock),
      "BAD_REQUEST",
      "writable: values",
    );
  });

  it("fills a prefixed id and order = count, and lists unknown keys", () => {
    const dataset: LoadedDataset = { books: loadRows([{ id: "b_1" }]) };
    const outcome = planCreateRecord(
      dataset,
      { collection: "books", record: { title: "Dune", colour: "blue", updatedAt: "x" } },
      clock,
    );
    expect(outcome.result).toMatchObject({
      record: { title: "Dune", order: 1 },
      ignoredKeys: ["colour"],
    });
    expect((outcome.result.record as { id: string }).id).toMatch(/^b_/);
  });

  it("rejects disagreeing ids and refuses a field with the wrong type", () => {
    expectToolError(
      () => planCreateRecord({}, { collection: "books", record: { id: "b_a" }, id: "b_b" }, clock),
      "BAD_REQUEST",
    );
    expectToolError(
      () =>
        planCreateRecord(
          { books: loadRows([]) },
          { collection: "books", record: { pages: "many" } },
          clock,
        ),
      "BAD_REQUEST",
      "books.pages",
    );
  });

  it("enforces the natural keys of budgets and settlements", () => {
    const budget = { categoryId: "fcat_food", month: "2026-11", cents: 100 };
    const outcome = planCreateRecord(
      { financeBudgets: loadRows([]) },
      { collection: "financeBudgets", id: "fcat_food:2026-11", record: budget },
      clock,
    );
    expect(outcome.result.record).toMatchObject({ id: "fcat_food:2026-11" });
    const cases: [Parameters<typeof planCreateRecord>[1], string][] = [
      [{ collection: "financeBudgets", record: budget }, "needs an explicit id"],
      [
        {
          collection: "financeBudgets",
          id: "fcat_food:2026-13",
          record: { ...budget, month: "2026-13" },
        },
        "01-12",
      ],
      [{ collection: "financeSettlements", id: "nov", record: { month: "2026-11" } }, "'YYYY-MM'"],
      [{ collection: "cardPrefs", record: {} }, "needs an explicit id"],
    ];
    for (const [input, message] of cases)
      expectToolError(
        () =>
          planCreateRecord(
            {
              financeBudgets: loadRows([]),
              financeSettlements: loadRows([]),
              cardPrefs: loadRows([]),
            },
            input,
            clock,
          ),
        "BAD_REQUEST",
        message,
      );
  });

  it("checks the natural key again when an update moves the month", () => {
    const dataset: LoadedDataset = {
      financeSettlements: loadRows([{ id: "2026-11", month: "2026-11" }]),
    };
    expectToolError(
      () =>
        planUpdateRecord(
          dataset,
          { collection: "financeSettlements", id: "2026-11", patch: { month: "2026-12" } },
          clock,
        ),
      "BAD_REQUEST",
      "expected 2026-12",
    );
  });

  it("validates record.id and link ids as single record ids", () => {
    expectToolError(
      () => planCreateRecord({}, { collection: "books", record: { id: "a/b" } }, clock),
      "BAD_REQUEST",
      "record.id",
    );
    const taskDataset: LoadedDataset = {
      tasks: loadRows([]),
      habits: loadRows([]),
      goals: loadRows([]),
      values: loadRows([]),
    };
    expectToolError(
      () =>
        planCreateRecord(taskDataset, { collection: "tasks", record: { goalId: "g/x" } }, clock),
      "BAD_REQUEST",
      "goalId",
    );
  });

  it("lists an inherited property name as an ignored key instead of failing", () => {
    const outcome = planCreateRecord(
      { books: loadRows([]) },
      { collection: "books", record: { title: "x", toString: 1 } },
      clock,
    );
    expect(outcome.result.ignoredKeys).toEqual(["toString"]);
  });

  it("trims a card's category before its length limit applies", () => {
    const category = ` ${"c".repeat(60)} `;
    const outcome = planCreateRecord(
      { cards: loadRows([]) },
      {
        collection: "cards",
        record: {
          type: "note",
          category,
          title: "T",
          body: "B",
          addedAt: "2026-11-20",
          box: null,
          lastReviewed: null,
          nextDue: null,
        },
      },
      clock,
    );
    expect(outcome.result.record).toMatchObject({ category: "c".repeat(60) });
  });

  it("normalises a card's category and clears slots its type doesn't use", () => {
    const outcome = planCreateRecord(
      { cards: loadRows([]) },
      {
        collection: "cards",
        record: {
          type: "note",
          category: "  Ideas ",
          title: "T",
          body: "B",
          author: "someone",
          addedAt: "2026-11-20",
          box: null,
          lastReviewed: null,
          nextDue: null,
        },
      },
      clock,
    );
    expect(outcome.result.record).toMatchObject({ category: "Ideas", author: null });
  });
});

describe("card recall conformance", () => {
  const promotedFact = {
    id: "c_1",
    type: "fact",
    category: "Language",
    title: "saudade",
    body: "A deep longing for something absent.",
    hasRecall: true,
    addedAt: "2026-11-20",
    box: null,
    lastReviewed: null,
    nextDue: null,
  };

  it("clears recall when a promoted fact becomes vocabulary", () => {
    const outcome = planUpdateRecord(
      { cards: loadRows([promotedFact]) },
      { collection: "cards", id: promotedFact.id, patch: { type: "vocabulary" } },
      clock,
    );
    expect(outcome.result.record).toMatchObject({ type: "vocabulary", hasRecall: false });
  });

  it("clears stray recall when creating a vocabulary card", () => {
    const outcome = planCreateRecord(
      { cards: loadRows([]) },
      { collection: "cards", record: { ...promotedFact, type: "vocabulary" } },
      clock,
    );
    expect(outcome.result.record).toMatchObject({ type: "vocabulary", hasRecall: false });
  });
});

describe("card list conformance", () => {
  it("normalises vocabulary lists in the planned update", () => {
    const vocabulary = {
      id: "c_1",
      type: "vocabulary",
      category: "Language",
      title: "saudade",
      body: "A deep longing for something absent.",
      addedAt: "2026-11-20",
      box: null,
      lastReviewed: null,
      nextDue: null,
    };
    const outcome = planUpdateRecord(
      { cards: loadRows([vocabulary]) },
      {
        collection: "cards",
        id: vocabulary.id,
        patch: { examples: ["  ", "usable"], synonyms: ["same", "Same"] },
      },
      clock,
    );

    expect(outcome.changeSet.operations).toMatchObject([
      { kind: "put", collection: "cards", record: { examples: ["usable"], synonyms: ["same"] } },
    ]);
  });
});

describe("card review schedule", () => {
  it("refuses a card in a box with no due date, which would never come due", () => {
    expect(() =>
      planCreateRecord(
        { cards: loadRows([]) },
        {
          collection: "cards",
          record: {
            type: "note",
            category: "Ideas",
            title: "T",
            body: "B",
            hasRecall: true,
            addedAt: "2026-11-20",
            box: 1,
            lastReviewed: null,
            nextDue: null,
          },
        },
        clock,
      ),
    ).toThrow(
      expect.objectContaining({ code: "BAD_REQUEST", message: expect.stringContaining("nextDue") }),
    );
  });
});

describe("protected fields and cardPrefs", () => {
  it("routes habit lifecycle fields to set_habit_state", () => {
    expectToolError(
      () =>
        planUpdateRecord(
          {},
          { collection: "habits", id: "h_1", patch: { pausedAt: "2026-11-20T00:00:00Z" } },
          clock,
        ),
      "BAD_REQUEST",
      "set_habit_state",
    );
  });

  it("keeps cardPrefs.migratedAt on update and refuses to patch it or delete the record", () => {
    const dataset: LoadedDataset = { cardPrefs: loadRows([prefs]) };
    const outcome = planUpdateRecord(
      dataset,
      { collection: "cardPrefs", id: "feed", patch: { mode: "due" } },
      clock,
    );
    expect(outcome.result.record).toMatchObject({ mode: "due", migratedAt: prefs.migratedAt });
    expectToolError(
      () =>
        planUpdateRecord(
          dataset,
          { collection: "cardPrefs", id: "feed", patch: { migratedAt: null } },
          clock,
        ),
      "BAD_REQUEST",
      "migratedAt",
    );
    expectToolError(
      () => planDeleteRecord(dataset, { collection: "cardPrefs", id: "feed" }),
      "BAD_REQUEST",
    );
  });

  it("refuses an id change in a patch", () => {
    expectToolError(
      () =>
        planUpdateRecord(
          { books: loadRows([{ id: "b_1" }]) },
          { collection: "books", id: "b_1", patch: { id: "b_2" } },
          clock,
        ),
      "BAD_REQUEST",
      "id can't be changed",
    );
  });
});

describe("finance category delete", () => {
  const categoryDataset = (transactions: Record<string, unknown>[]): LoadedDataset => ({
    financeCategories: loadRows([{ id: "fcat_fun" }]),
    financeTransactions: loadRows(transactions),
    financeMerchants: loadRows([]),
    financeBudgets: loadRows([{ id: "fcat_fun:2026-11", categoryId: "fcat_fun" }]),
  });

  it("refuses a category a transaction still uses", () => {
    expectToolError(
      () =>
        planDeleteRecord(categoryDataset([{ id: "ftxn_1", categoryId: "fcat_fun" }]), {
          collection: "financeCategories",
          id: "fcat_fun",
        }),
      "BAD_REQUEST",
      "1 transaction",
    );
  });

  it("cascades an unused category's budgets behind a confirmation, guarded on references", () => {
    const dataset = categoryDataset([]);
    let digest = "";
    try {
      planDeleteRecord(dataset, { collection: "financeCategories", id: "fcat_fun" });
    } catch (error) {
      digest = String((error as { detail?: { confirmCascade?: string } }).detail?.confirmCascade);
    }
    expect(digest).toMatch(/^[0-9a-f]{16}$/);
    const outcome = planDeleteRecord(dataset, {
      collection: "financeCategories",
      id: "fcat_fun",
      confirmCascade: digest,
    });
    expect(outcome.changeSet.operations.map((operation) => operation.kind)).toEqual([
      "remove",
      "remove",
    ]);
    expect(outcome.changeSet.guards).toEqual([
      {
        collection: "financeTransactions",
        field: "categoryId",
        value: "fcat_fun",
        expectedIds: [],
      },
      {
        collection: "financeMerchants",
        field: "defaultCategoryId",
        value: "fcat_fun",
        expectedIds: [],
      },
      { collection: "financeBudgets", field: "categoryId", value: "fcat_fun", expectedIds: [] },
    ]);
    expect(listRequiredCollections("financeCategories")).toContain("financeBudgets");
  });
});

describe("generic delete", () => {
  it("removes a plain record against its snapshot and reports a missing one", () => {
    const dataset: LoadedDataset = { movies: loadRows([{ id: "m_1" }]) };
    expect(
      planDeleteRecord(dataset, { collection: "movies", id: "m_1" }).changeSet.operations,
    ).toEqual([
      {
        kind: "remove",
        collection: "movies",
        id: "m_1",
        expect: { updateTime: "@m_1" },
        storedBytes: 0,
      },
    ]);
    expectToolError(
      () => planDeleteRecord(dataset, { collection: "movies", id: "m_2" }),
      "NOT_FOUND",
    );
  });
});

describe("finance app parity", () => {
  const account = { id: "a", slug: "daily", displayName: "Daily" };
  const txn = {
    id: "t",
    description: "Coffee 12345",
    txnDate: clock.today,
    payer: "me",
    isHousehold: false,
    myShareBps: 10000,
    amountCents: -2000,
    categoryId: null,
    merchantId: null,
  };
  const dataset: LoadedDataset = {
    financeAccounts: loadRows([account]),
    financeTransactions: loadRows([txn]),
    financeMerchants: loadRows([]),
    financeSettlements: loadRows([
      {
        id: "2026-11",
        month: "2026-11",
        status: "open",
        settledAt: null,
        settledBalanceCents: null,
        carriedDeltaCents: 150,
      },
    ]),
  };

  it("shares an expense moved to the partner by default", () => {
    const input = {
      collection: "financeTransactions",
      id: "t",
      patch: { payer: "partner" },
    } as const;
    expect(planUpdateRecord(dataset, input, clock).result.record).toMatchObject({
      isHousehold: true,
      myShareBps: 5000,
    });
    expect(
      planCreateRecord(
        dataset,
        {
          collection: "financeTransactions",
          record: { id: "t_new", payer: "partner" },
        },
        clock,
      ).result.record,
    ).toMatchObject({ isHousehold: true, myShareBps: 5000 });
  });

  it("resets a personal row to full share before sharing it again", () => {
    const shared = { ...txn, isHousehold: true, myShareBps: 2500 };
    const updateSharing = (row: Record<string, unknown>, isHousehold: boolean) =>
      planUpdateRecord(
        { ...dataset, financeTransactions: loadRows([row]) },
        { collection: "financeTransactions", id: txn.id, patch: { isHousehold } },
        clock,
      ).result.record as typeof txn;
    const personal = updateSharing(shared, false);
    expect(personal).toMatchObject({ isHousehold: false, myShareBps: 10000 });
    expect(updateSharing(personal, true)).toMatchObject({ isHousehold: true, myShareBps: 5000 });
  });

  it("requires archive instead of account deletion", () => {
    expectToolError(
      () =>
        planDeleteRecord(dataset, {
          collection: "financeAccounts",
          id: "a",
        }),
      "BAD_REQUEST",
      "archivedAt",
    );
  });

  it("freezes the actual household balance when settling", () => {
    const outcome = planUpdateRecord(
      {
        ...dataset,
        financeTransactions: loadRows([{ ...txn, isHousehold: true, myShareBps: 5000 }]),
      },
      {
        collection: "financeSettlements",
        id: "2026-11",
        patch: { status: "settled" },
      },
      clock,
    );
    expect(outcome.result.record).toMatchObject({
      status: "settled",
      settledAt: clock.today,
      settledBalanceCents: 1150,
    });
  });

  it("keeps an empty month open when a freeze is requested", () => {
    const target = { collection: "financeSettlements", id: "2026-11" } as const;
    const empty = { ...dataset, financeTransactions: loadRows([]) };
    const clockedUpdate = planUpdateRecord(
      empty,
      { ...target, patch: { status: "settled" } },
      clock,
    );
    const clockedCreate = planCreateRecord(
      { ...empty, financeSettlements: loadRows([]) },
      { ...target, record: { month: target.id, status: "settled" } },
      clock,
    );
    for (const outcome of [clockedUpdate, clockedCreate])
      expect(outcome.result.record).toMatchObject({
        status: "open",
        settledAt: null,
        settledBalanceCents: null,
      });
  });

  it.each([
    { frozen: 1000, paid: 50, expected: 1000, settledAt: "2026-11-19" },
    { frozen: 900, paid: 1000, expected: 900, settledAt: "2026-11-19" },
    { frozen: 900, paid: 50, expected: 1000, settledAt: clock.today },
  ])("only refreshes a genuinely amended snapshot ($frozen frozen, $paid paid)", ({
    frozen,
    paid,
    expected,
    settledAt,
  }) => {
    const outcome = planUpdateRecord(
      {
        ...dataset,
        financeTransactions: loadRows([{ ...txn, isHousehold: true, myShareBps: 5000 }]),
        financeSettlements: loadRows([
          {
            id: "2026-11",
            month: "2026-11",
            status: "settled",
            settledAt: "2026-11-19",
            settledBalanceCents: frozen,
            paidCents: paid,
          },
        ]),
      },
      {
        collection: "financeSettlements",
        id: "2026-11",
        patch: { status: "settled" },
      },
      clock,
    );
    expect(outcome.result.record).toMatchObject({
      status: "settled",
      settledAt,
      settledBalanceCents: expected,
      paidCents: paid,
    });
  });

  it("reopens a month without rewriting its frozen snapshot or payment", () => {
    const record = {
      id: "2026-11",
      month: "2026-11",
      status: "settled",
      settledAt: "2026-11-19",
      settledBalanceCents: 600,
      paidCents: 100,
    };
    const outcome = planUpdateRecord(
      { ...dataset, financeSettlements: loadRows([record]) },
      {
        collection: "financeSettlements",
        id: record.id,
        patch: { status: "open" },
      },
      clock,
    );
    expect(outcome.result.record).toMatchObject({ ...record, status: "open" });
  });

  it("derives a unique slug and rejects changing or reusing it", () => {
    expect(
      planCreateRecord(
        dataset,
        {
          collection: "financeAccounts",
          record: { displayName: "Daily" },
        },
        clock,
      ).result.record,
    ).toMatchObject({ slug: "daily-2" });
    expectToolError(
      () =>
        planCreateRecord(
          dataset,
          {
            collection: "financeAccounts",
            record: { displayName: "Daily", slug: "daily" },
          },
          clock,
        ),
      "CONFLICT",
      "slug",
    );
    expectToolError(
      () =>
        planUpdateRecord(
          dataset,
          {
            collection: "financeAccounts",
            id: "a",
            patch: { slug: "new" },
          },
          clock,
        ),
      "BAD_REQUEST",
      "slug",
    );
  });

  function planCoffeeFiling(merchants: Record<string, unknown>[]) {
    return planUpdateRecord(
      { ...dataset, financeMerchants: loadRows(merchants) },
      { collection: "financeTransactions", id: "t", patch: { categoryId: "food" } },
      clock,
    );
  }

  it("claims a new merchant pattern and files the linked transaction together", () => {
    const { changeSet, result } = planCoffeeFiling([]);
    const [merchant] = changeSet.operations;
    expect(merchant).toMatchObject({ kind: "put", collection: "financeMerchants" });
    if (merchant.kind !== "put") throw new Error("merchant write is missing");
    const { id } = merchant.record;
    expect(changeSet.operations).toMatchObject([
      {
        kind: "put",
        collection: "financeMerchants",
        expect: { absent: true },
        record: { id, pattern: "COFFEE", defaultCategoryId: "food", lastSeenAt: txn.txnDate },
      },
      {
        kind: "put",
        collection: "financeTransactions",
        expect: { updateTime: "@t" },
        record: { id: "t", categoryId: "food", merchantId: id },
      },
    ]);
    expect(changeSet.guards).toEqual([
      {
        collection: "financeMerchants",
        field: "pattern",
        value: "COFFEE",
        expectedIds: [id],
        claimedBy: `financeMerchants/${id}`,
      },
    ]);
    expect(result.record).toMatchObject({ id: "t", categoryId: "food", merchantId: id });
  });

  it("teaches the existing merchant with its loaded version", () => {
    const { changeSet } = planCoffeeFiling([{ id: "merchant", pattern: "COFFEE", timesSeen: 3 }]);
    expect(changeSet.operations).toMatchObject([
      {
        kind: "put",
        collection: "financeMerchants",
        expect: { updateTime: "@merchant" },
        record: { id: "merchant", defaultCategoryId: "food", timesSeen: 3 },
      },
      {
        kind: "put",
        collection: "financeTransactions",
        expect: { updateTime: "@t" },
        record: { id: "t", categoryId: "food", merchantId: "merchant" },
      },
    ]);
    expect(changeSet.guards).toEqual([]);
  });
});

it("renames matching cards and feed preferences in one plan", () => {
  const outcome = planRenameCardCategory(
    {
      cards: loadRows([
        { id: "c_first", type: "note", category: "Old" },
        { id: "c_second", type: "note", category: "NEW" },
        { id: "c_other", category: "Other" },
      ]),
      cardPrefs: loadRows([{ ...prefs, categories: ["old", "NEW", "Other"] }]),
    },
    { from: "old", to: " New " },
  );
  expect(outcome.changeSet.operations).toMatchObject([
    { kind: "put", collection: "cards", record: { id: "c_first", category: "New" } },
    { kind: "put", collection: "cards", record: { id: "c_second", category: "New" } },
    { kind: "put", collection: "cardPrefs", record: { categories: ["New", "Other"] } },
  ]);
});

it("renames a category held only by a saved algorithm", () => {
  const algorithm = { id: "alg_1", name: "Old things", categories: ["old", "Other"] };
  const outcome = planRenameCardCategory(
    {
      cards: loadRows([]),
      cardPrefs: loadRows([{ ...prefs, categories: [], algorithms: [algorithm] }]),
    },
    { from: "Old", to: "New" },
  );
  expect(outcome.changeSet.operations).toMatchObject([
    {
      kind: "put",
      collection: "cardPrefs",
      record: { categories: [], algorithms: [{ id: "alg_1", categories: ["New", "Other"] }] },
    },
  ]);
});

it("normalizes the stored schedule of an unlearnable quote while renaming it", () => {
  const quote = {
    id: "c_quote",
    type: "quote",
    category: "Old",
    title: "A quote",
    body: "As written",
    hasRecall: false,
    addedAt: clock.today,
    box: 2,
    nextDue: clock.today,
    lastReviewed: clock.today,
  };
  const outcome = planRenameCardCategory(
    {
      cards: loadRows([quote]),
      cardPrefs: loadRows([]),
    },
    { from: "Old", to: "New" },
  );
  expect(outcome.changeSet.operations).toMatchObject([
    {
      kind: "put",
      collection: "cards",
      record: { id: quote.id, category: "New", box: null, nextDue: null, lastReviewed: null },
    },
  ]);
  for (const operation of outcome.changeSet.operations) {
    if (operation.kind === "put")
      expect(createSchemasByCollection.cards.safeParse(operation.record).success).toBe(true);
  }
});
