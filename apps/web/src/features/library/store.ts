import { uid } from "@vega/shared";
import { savePut, saveRemove } from "@/core/store/persist";
import type { Slice } from "@/core/store/slice";
import type { Book, Movie } from "./model";

export interface LibrarySlice {
  books: Book[];
  movies: Movie[];

  addBook: (patch?: Partial<Book>) => Book;
  updateBook: (id: string, patch: Partial<Book>) => void;
  removeBook: (id: string) => void;

  addMovie: (patch?: Partial<Movie>) => Movie;
  updateMovie: (id: string, patch: Partial<Movie>) => void;
  removeMovie: (id: string) => void;
}

export const createLibrarySlice: Slice<LibrarySlice> = (set, get) => ({
  books: [],
  movies: [],

  addBook: (patch = {}) => {
    const book: Book = {
      id: patch.id ?? uid("b_"),
      title: patch.title ?? "Untitled",
      author: patch.author ?? "",
      status: patch.status ?? "queued",
      rating: patch.rating ?? null,
      pages: patch.pages ?? null,
      currentPage: patch.currentPage ?? null,
      startedAt: patch.startedAt ?? null,
      finishedAt: patch.finishedAt ?? null,
      valueId: patch.valueId ?? null,
      note: patch.note ?? "",
      order: patch.order ?? get().books.length,
    };
    set((s) => ({ books: [...s.books, book] }));
    savePut("books", book);
    return book;
  },
  updateBook: (id, patch) => {
    let next: Book | undefined;
    set((s) => ({
      books: s.books.map((b) => {
        if (b.id !== id) return b;
        next = { ...b, ...patch, id };
        return next;
      }),
    }));
    if (next) savePut("books", next);
  },
  removeBook: (id) => {
    set((s) => ({ books: s.books.filter((b) => b.id !== id) }));
    saveRemove("books", id);
  },

  addMovie: (patch = {}) => {
    const movie: Movie = {
      id: patch.id ?? uid("m_"),
      title: patch.title ?? "Untitled",
      year: patch.year ?? null,
      director: patch.director ?? "",
      status: patch.status ?? "queued",
      rating: patch.rating ?? null,
      watchedAt: patch.watchedAt ?? null,
      note: patch.note ?? "",
      order: patch.order ?? get().movies.length,
    };
    set((s) => ({ movies: [...s.movies, movie] }));
    savePut("movies", movie);
    return movie;
  },
  updateMovie: (id, patch) => {
    let next: Movie | undefined;
    set((s) => ({
      movies: s.movies.map((m) => {
        if (m.id !== id) return m;
        next = { ...m, ...patch, id };
        return next;
      }),
    }));
    if (next) savePut("movies", next);
  },
  removeMovie: (id) => {
    set((s) => ({ movies: s.movies.filter((m) => m.id !== id) }));
    saveRemove("movies", id);
  },
});
