import type { CyanClient } from "./client.js";
import type { Filter, Page, RecordId } from "./types.js";

type AnySchema = Record<string, object>;

/** Fluent query builder for generated collection APIs. */
export class CollectionQuery<
  Schema extends { [K in keyof Schema]: object } = AnySchema,
  K extends keyof Schema & string = keyof Schema & string,
> {
  private readonly selected: string[] = [];
  private readonly expanded: string[] = [];
  private readonly sortFields: string[] = [];
  private filter: Filter = {};
  private pageOptions: { limit?: number; cursor?: string; page?: number } = {};

  constructor(
    private readonly client: CyanClient<Schema>,
    private readonly collection: K,
  ) {}

  select(fields: readonly string[]): this {
    this.selected.splice(0, this.selected.length, ...fields);
    return this;
  }

  expand(...relations: string[]): this {
    this.expanded.push(...relations.flatMap((value) => value.split(",")).filter(Boolean));
    return this;
  }

  where(field: string, operator: string, value: unknown): this {
    this.filter = { ...this.filter, [field]: { [operator]: value } } as Filter;
    return this;
  }

  and(...conditions: Filter[]): this {
    this.filter = { $and: [this.filter, ...conditions] };
    return this;
  }

  or(...conditions: Filter[]): this {
    this.filter = { $or: [this.filter, ...conditions] };
    return this;
  }

  orderBy(field: string, direction: "asc" | "desc" = "asc"): this {
    this.sortFields.push(direction === "desc" ? `-${field}` : field);
    return this;
  }

  paginate(options: { limit?: number; cursor?: string; page?: number } = {}): Promise<Page<Schema[K]>> {
    this.pageOptions = options;
    return this.client.listPage(this.collection, {
      select: this.selected,
      expand: this.expanded,
      sort: this.sortFields,
      filter: Object.keys(this.filter).length ? this.filter : undefined,
      perPage: options.limit,
      cursor: options.cursor,
      page: options.page,
    });
  }

  list(): Promise<Schema[K][]> {
    return this.client.list(this.collection, {
      select: this.selected,
      expand: this.expanded,
      sort: this.sortFields,
      filter: Object.keys(this.filter).length ? this.filter : undefined,
      perPage: this.pageOptions.limit,
      cursor: this.pageOptions.cursor,
      page: this.pageOptions.page,
    });
  }

  get(id: RecordId): Promise<Schema[K]> {
    return this.client.get(this.collection, id, {
      select: this.selected,
      expand: this.expanded,
    });
  }
}
