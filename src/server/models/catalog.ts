import { Schema, type Types } from "mongoose";
import { collectionName, modelName } from "@/server/models/names";
import { registerModel } from "@/server/models/register";
import { notifyTagsInvalidated } from "@/lib/cache-tags";

export interface FaqDoc {
  q?: string;
  a?: string;
}

export interface CategoryFieldDoc {
  key: string;
  label: string;
  type:
    | "text"
    | "textarea"
    | "number"
    | "select"
    | "multiselect"
    | "boolean"
    | "bool"
    | "date"
    | "range";
  required?: boolean;
  options?: string[];
  min?: number | null;
  max?: number | null;
  unit?: string;
  order?: number;
  enabled?: boolean;
  filterable?: boolean;
  shownOnCard?: boolean;
  placeholder?: string;
  help?: string;
  optionLabels?: Record<string, string>;
}

/** people: dating, friendship, personals. Live video tours can never be switched on for these. */
export const CATEGORY_KINDS = ["goods", "property", "vehicle", "job", "service", "people"] as const;
/** H7.167: a kind is a key an admin can add. The six built-in keys stay; any other key comes from the Kinds manager. */
export type CategoryKind = string;

export interface CatalogPhotoDoc {
  mediaId: Types.ObjectId;
  focusX: number;
  focusY: number;
  alt?: string;
}

export interface CatalogBandDoc {
  mediaId: Types.ObjectId;
  phoneMediaId?: Types.ObjectId;
  focusX: number;
  focusY: number;
  alt?: string;
}

export interface CategoryDoc {
  _id?: Types.ObjectId;
  slug: string;
  name: string;
  description?: string;
  parentId?: Types.ObjectId | null;
  enabled?: boolean;
  kind?: CategoryKind;
  /** H7.4c: the line icon shown when the category has no photo. Empty means the default for its kind. */
  icon?: string;
  /** Live video tour switch (H6.5). Off by default. */
  videoTourEnabled?: boolean;
  videoTourCoins?: number;
  order?: number;
  fields?: CategoryFieldDoc[];
  oldSlugs?: string[];
  deletedAt?: Date | null;
  seoTitleTemplate?: string;
  seoDescriptionTemplate?: string;
  seoTitle?: string;
  seoDescription?: string;
  h1?: string;
  introHtml?: string;
  faqs?: FaqDoc[];
  noindex?: boolean;
  canonicalOverride?: string;
  minListingsIndex?: number;
  minListingsLocality?: number;
  /** Photos per ad for a superadmin partner import (H6.12). Null means the default of 10. */
  importMaxPhotos?: number | null;
  photo?: CatalogPhotoDoc;
  band?: CatalogBandDoc;
  seedBatch?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export type LocationLevel = "country" | "state" | "city" | "district" | "locality";

export interface LocationDoc {
  _id?: Types.ObjectId;
  type: LocationLevel;
  slug: string;
  name: string;
  parentId?: Types.ObjectId | null;
  enabled?: boolean;
  order?: number;
  countryCode?: string;
  /** Countries only: listed under "Popular" in the header menu. When no enabled country has it set, every enabled country counts as popular. */
  popular?: boolean;
  oldSlugs?: string[];
  seoTitle?: string;
  seoDescription?: string;
  h1?: string;
  introHtml?: string;
  landingHtml?: string;
  faqs?: FaqDoc[];
  noindex?: boolean;
  canonicalOverride?: string;
  photo?: CatalogPhotoDoc;
  band?: CatalogBandDoc;
  seedBatch?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const focusPoint = { type: Number, min: 0, max: 100, default: 50 };
const catalogPhotoSchema = new Schema<CatalogPhotoDoc>(
  { mediaId: { type: Schema.Types.ObjectId, required: true }, focusX: focusPoint, focusY: focusPoint, alt: { type: String } },
  { _id: false },
);
const catalogBandSchema = new Schema<CatalogBandDoc>(
  { mediaId: { type: Schema.Types.ObjectId, required: true }, phoneMediaId: { type: Schema.Types.ObjectId }, focusX: focusPoint, focusY: focusPoint, alt: { type: String } },
  { _id: false },
);

const fieldDefinitionSchema = new Schema<CategoryFieldDoc>(
  {
    key: { type: String, required: true },
    label: { type: String, required: true },
    type: {
      type: String,
      enum: [
        "text",
        "textarea",
        "number",
        "select",
        "multiselect",
        "boolean",
        "bool",
        "date",
        "range",
      ],
      required: true,
    },
    required: { type: Boolean, default: false },
    options: { type: [String], default: [] },
    min: { type: Number, default: null },
    max: { type: Number, default: null },
    unit: { type: String, default: "" },
    order: { type: Number, default: 0 },
    enabled: { type: Boolean, default: true },
    filterable: { type: Boolean, default: true },
    shownOnCard: { type: Boolean, default: false },
    placeholder: { type: String, default: "" },
    help: { type: String, default: "" },
    optionLabels: { type: Schema.Types.Mixed, default: {} },
  },
  { _id: false },
);

const categorySchema = new Schema<CategoryDoc>(
  {
    slug: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    description: { type: String, default: "" },
    parentId: { type: Schema.Types.ObjectId, default: null },
    enabled: { type: Boolean, default: true },
    /** No default: a category without a kind fails closed for tours until an admin sets one (H6.5, relay #40). */
    kind: { type: String },
    icon: { type: String, default: "" },
    videoTourEnabled: { type: Boolean, default: false },
    videoTourCoins: { type: Number, default: 1, min: 1, max: 100 },
    order: { type: Number, default: 0 },
    fields: { type: [fieldDefinitionSchema], default: [] },
    oldSlugs: { type: [String], default: [] },
    deletedAt: { type: Date, default: null },
    seoTitleTemplate: { type: String, default: "" },
    seoDescriptionTemplate: { type: String, default: "" },
    seoTitle: { type: String, default: "" },
    seoDescription: { type: String, default: "" },
    h1: { type: String, default: "" },
    introHtml: { type: String, default: "" },
    faqs: { type: [{ q: { type: String }, a: { type: String } }], default: [] },
    noindex: { type: Boolean, default: false },
    canonicalOverride: { type: String, default: "" },
    minListingsIndex: { type: Number, default: 3 },
    minListingsLocality: { type: Number, default: 10 },
    importMaxPhotos: { type: Number, default: null, min: 1, max: 30 },
    photo: { type: catalogPhotoSchema, default: undefined },
    band: { type: catalogBandSchema, default: undefined },
    seedBatch: { type: String },
  },
  { timestamps: true, collection: collectionName("categories", "Category") },
);
categorySchema.index({ parentId: 1, order: 1 });
categorySchema.index({ oldSlugs: 1 });

const locationSchema = new Schema<LocationDoc>(
  {
    type: {
      type: String,
      enum: ["country", "state", "city", "district", "locality"],
      required: true,
    },
    slug: { type: String, required: true },
    name: { type: String, required: true },
    parentId: { type: Schema.Types.ObjectId, default: null },
    enabled: { type: Boolean, default: true },
    order: { type: Number, default: 0 },
    countryCode: { type: String, default: "IN" },
    popular: { type: Boolean },
    oldSlugs: { type: [String], default: [] },
    seoTitle: { type: String, default: "" },
    seoDescription: { type: String, default: "" },
    h1: { type: String, default: "" },
    introHtml: { type: String, default: "" },
    landingHtml: { type: String, default: "" },
    faqs: { type: [{ q: { type: String }, a: { type: String } }], default: [] },
    noindex: { type: Boolean, default: false },
    canonicalOverride: { type: String, default: "" },
    photo: { type: catalogPhotoSchema, default: undefined },
    band: { type: catalogBandSchema, default: undefined },
    seedBatch: { type: String },
  },
  { timestamps: true, collection: collectionName("locations", "Location") },
);
locationSchema.index({ parentId: 1, type: 1, slug: 1 }, { unique: true });
locationSchema.index({ type: 1, enabled: 1, order: 1 });
locationSchema.index({ oldSlugs: 1 });

/**
 * The place list is cached for hours (src/server/locations/rows-cache.ts), so every write through Mongoose clears it at once.
 * Raw driver writes (Location.collection.*) skip these hooks and must clear the "locations" tag themselves
 * (refreshPublicCache(caller, { locations: true }) does).
 */
const forgetPlaces = () => notifyTagsInvalidated(["locations"]);
const LOCATION_QUERY_WRITES = ["updateOne", "updateMany", "deleteOne", "deleteMany", "findOneAndUpdate", "findOneAndDelete", "findOneAndReplace", "replaceOne"] as const;
for (const op of LOCATION_QUERY_WRITES) locationSchema.post(op, { query: true, document: false }, forgetPlaces);
locationSchema.post("save", forgetPlaces);
locationSchema.post("deleteOne", { document: true, query: false }, forgetPlaces);
locationSchema.post("insertMany", forgetPlaces);
locationSchema.post("bulkWrite", forgetPlaces);

export interface CategoryKindDoc {
  _id?: Types.ObjectId;
  key: string;
  name: string;
  icon?: string;
  /** Photos per ad for staff-made ads and imports when the category sets none. Null means the default of 10. */
  maxPhotos?: number | null;
  showPrice?: boolean;
  showMap?: boolean;
  showContact?: boolean;
  /** Live video tours are allowed for categories of this kind. Never for people listings, whatever this says. */
  videoTours?: boolean;
  builtIn?: boolean;
  order?: number;
  /** Removed kinds stay in the database so Undo can bring them back. */
  removed?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

const categoryKindSchema = new Schema<CategoryKindDoc>(
  {
    key: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    icon: { type: String, default: "" },
    maxPhotos: { type: Number, default: null },
    showPrice: { type: Boolean, default: true },
    showMap: { type: Boolean, default: true },
    showContact: { type: Boolean, default: true },
    videoTours: { type: Boolean, default: false },
    builtIn: { type: Boolean, default: false },
    order: { type: Number, default: 0 },
    removed: { type: Boolean, default: false },
  },
  { timestamps: true, collection: "category_kinds" },
);

export const Category = registerModel<CategoryDoc>(modelName("Category"), categorySchema);
export const CategoryKindDef = registerModel<CategoryKindDoc>("CategoryKindDef", categoryKindSchema);
export const Location = registerModel<LocationDoc>(modelName("Location"), locationSchema);
