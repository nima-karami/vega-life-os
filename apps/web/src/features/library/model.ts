/**
 * Library "collections" — an extensible pattern. Books is built out; Movies ride the
 * same shape so new collections are cheap to add.
 */

type BookStatus = "queued" | "reading" | "finished" | "abandoned";

export interface Book {
  id: string;
  title: string;
  author: string;
  status: BookStatus;
  rating: number | null; // 0..5
  pages: number | null;
  currentPage: number | null;
  startedAt: string | null; // ISO date
  finishedAt: string | null; // ISO date
  /** optional link to a value this reading serves */
  valueId: string | null;
  note: string;
  order: number;
}

type MovieStatus = "queued" | "watched";

export interface Movie {
  id: string;
  title: string;
  year: number | null;
  director: string;
  status: MovieStatus;
  rating: number | null; // 0..5
  watchedAt: string | null; // ISO date
  note: string;
  order: number;
}
