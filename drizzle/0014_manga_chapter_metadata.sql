CREATE TABLE "manga_chapter" (
	"id" serial PRIMARY KEY NOT NULL,
	"manga_id" integer NOT NULL,
	"language" text NOT NULL,
	"number" numeric(8, 2) NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "manga_chapter_source" (
	"id" serial PRIMARY KEY NOT NULL,
	"chapter_id" integer NOT NULL,
	"provider" text NOT NULL,
	"ref" text NOT NULL,
	"page_count" integer,
	"group_name" text,
	"priority" integer DEFAULT 100 NOT NULL,
	"scraped_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "manga_chapter_info" (
	"id" serial PRIMARY KEY NOT NULL,
	"manga_id" integer NOT NULL,
	"number" numeric(8, 2) NOT NULL,
	"volume" numeric(8, 2),
	"title" text,
	"title_native" text,
	"published_at" date,
	"published_official" boolean DEFAULT false NOT NULL,
	"published_by" text,
	"page_count" integer,
	"sources" text[] DEFAULT '{}' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "manga_publication_info" (
	"manga_id" integer PRIMARY KEY NOT NULL,
	"latest_chapter" numeric(8, 2),
	"latest_chapter_at" date,
	"final_volume" integer,
	"total_chapters" integer,
	"licensed" boolean,
	"scanlation_completed" boolean,
	"anime_start" text,
	"anime_end" text,
	"publishers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"magazines" text[] DEFAULT '{}' NOT NULL,
	"sources" text[] DEFAULT '{}' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "manga_volume_info" (
	"id" serial PRIMARY KEY NOT NULL,
	"manga_id" integer NOT NULL,
	"volume" numeric(8, 2) NOT NULL,
	"cover_url" text,
	"cover_locale" text,
	"sources" text[] DEFAULT '{}' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "anime" ADD COLUMN "is_adult" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "manga" ADD COLUMN "is_adult" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "manga_external_ids" ADD COLUMN "mangadex_id" text;--> statement-breakpoint
ALTER TABLE "manga_external_ids" ADD COLUMN "mangaupdates_id" bigint;--> statement-breakpoint
ALTER TABLE "manga_external_ids" ADD COLUMN "mangabaka_id" integer;--> statement-breakpoint
ALTER TABLE "anime_media" ADD COLUMN "width" integer;--> statement-breakpoint
ALTER TABLE "anime_media" ADD COLUMN "height" integer;--> statement-breakpoint
ALTER TABLE "music" ADD COLUMN "is_safe" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "music" ADD COLUMN "popularity" integer;--> statement-breakpoint
ALTER TABLE "manga_chapter" ADD CONSTRAINT "manga_chapter_manga_id_manga_mal_id_fk" FOREIGN KEY ("manga_id") REFERENCES "public"."manga"("mal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manga_chapter_source" ADD CONSTRAINT "manga_chapter_source_chapter_id_manga_chapter_id_fk" FOREIGN KEY ("chapter_id") REFERENCES "public"."manga_chapter"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manga_chapter_info" ADD CONSTRAINT "manga_chapter_info_manga_id_manga_mal_id_fk" FOREIGN KEY ("manga_id") REFERENCES "public"."manga"("mal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manga_publication_info" ADD CONSTRAINT "manga_publication_info_manga_id_manga_mal_id_fk" FOREIGN KEY ("manga_id") REFERENCES "public"."manga"("mal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manga_volume_info" ADD CONSTRAINT "manga_volume_info_manga_id_manga_mal_id_fk" FOREIGN KEY ("manga_id") REFERENCES "public"."manga"("mal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "manga_chapter_manga_language_number_unique" ON "manga_chapter" USING btree ("manga_id","language","number");--> statement-breakpoint
CREATE UNIQUE INDEX "manga_chapter_source_chapter_provider_unique" ON "manga_chapter_source" USING btree ("chapter_id","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "manga_chapter_info_manga_number_unique" ON "manga_chapter_info" USING btree ("manga_id","number");--> statement-breakpoint
CREATE INDEX "manga_chapter_info_published_idx" ON "manga_chapter_info" USING btree ("published_at");--> statement-breakpoint
CREATE UNIQUE INDEX "manga_volume_info_manga_volume_unique" ON "manga_volume_info" USING btree ("manga_id","volume");--> statement-breakpoint
CREATE INDEX "anime_mal_id_rating_members_idx" ON "anime" USING btree ("mal_id","rating","members");--> statement-breakpoint
CREATE INDEX "anime_title_lower_idx" ON "anime" USING btree (lower("title"));--> statement-breakpoint
CREATE INDEX "anime_title_english_lower_idx" ON "anime" USING btree (lower("title_english"));--> statement-breakpoint
CREATE INDEX "anime_safe_mal_id_idx" ON "anime" USING btree ("mal_id") WHERE NOT "anime"."is_adult";--> statement-breakpoint
CREATE INDEX "anime_members_mal_id_idx" ON "anime" USING btree ("members" DESC NULLS LAST,"mal_id");--> statement-breakpoint
CREATE INDEX "anime_score_rank_mal_id_idx" ON "anime" USING btree ("score" DESC NULLS LAST,"rank","mal_id");--> statement-breakpoint
CREATE INDEX "anime_airing_popularity_rank_idx" ON "anime" USING btree ((("status" = 'Currently Airing')) DESC NULLS LAST,"popularity_rank") WHERE "anime"."popularity_rank" > 0;--> statement-breakpoint
CREATE INDEX "artist_name_trgm_idx" ON "artist" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "character_favorites_mal_id_idx" ON "character" USING btree ("favorites" DESC NULLS LAST,"mal_id");--> statement-breakpoint
CREATE INDEX "manga_serialization_idx" ON "manga" USING btree ("serialization");--> statement-breakpoint
CREATE INDEX "manga_title_lower_idx" ON "manga" USING btree (lower("title"));--> statement-breakpoint
CREATE INDEX "manga_title_english_lower_idx" ON "manga" USING btree (lower("title_english"));--> statement-breakpoint
CREATE INDEX "manga_safe_mal_id_idx" ON "manga" USING btree ("mal_id") WHERE NOT "manga"."is_adult";--> statement-breakpoint
CREATE INDEX "manga_list_score_idx" ON "manga" USING btree ("score" DESC NULLS LAST,"ranking","mal_id") WHERE NOT "manga"."is_adult";--> statement-breakpoint
CREATE INDEX "manga_members_mal_id_idx" ON "manga" USING btree ("members" DESC NULLS LAST,"mal_id");--> statement-breakpoint
CREATE INDEX "manga_publishing_popularity_rank_idx" ON "manga" USING btree ((("status" = 'currently_publishing')) DESC NULLS LAST,"popularity_rank") WHERE "manga"."popularity_rank" > 0;--> statement-breakpoint
CREATE INDEX "music_safe_popularity_idx" ON "music" USING btree ("popularity" DESC NULLS LAST,"id") WHERE "music"."is_safe";--> statement-breakpoint
CREATE INDEX "music_title_search_trgm_idx" ON "music" USING gin (replace(lower(coalesce("title", '')), ' ', '') gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "anime_character" ADD CONSTRAINT "anime_character_role_check" CHECK ("anime_character"."role" IN ('Main', 'Supporting', 'Background'));--> statement-breakpoint
ALTER TABLE "anime_relation" ADD CONSTRAINT "anime_relation_type_check" CHECK ("anime_relation"."relation_type" IN ('Sequel', 'Prequel', 'Side Story', 'Alternative Setting', 'Alternative Version', 'Parent Story', 'Full Story', 'Spin-off', 'Summary', 'Character', 'Adaptation', 'Other'));--> statement-breakpoint
ALTER TABLE "anime_relation" ADD CONSTRAINT "anime_relation_no_self_check" CHECK ("anime_relation"."anime_id" <> "anime_relation"."related_anime_id");--> statement-breakpoint
ALTER TABLE "manga" ADD CONSTRAINT "manga_status_check" CHECK ("manga"."status" IS NULL OR "manga"."status" IN ('currently_publishing', 'discontinued', 'finished', 'not_yet_published', 'on_hiatus'));--> statement-breakpoint
ALTER TABLE "manga_character" ADD CONSTRAINT "manga_character_role_check" CHECK ("manga_character"."role" IN ('Main', 'Supporting', 'Background'));--> statement-breakpoint
ALTER TABLE "manga_relation" ADD CONSTRAINT "manga_relation_type_check" CHECK ("manga_relation"."relation_type" IN ('Sequel', 'Prequel', 'Side Story', 'Alternative Setting', 'Alternative Version', 'Parent Story', 'Full Story', 'Spin-off', 'Summary', 'Character', 'Adaptation', 'Other'));--> statement-breakpoint
ALTER TABLE "manga_relation" ADD CONSTRAINT "manga_relation_no_self_check" CHECK ("manga_relation"."manga_id" <> "manga_relation"."related_manga_id");--> statement-breakpoint
ALTER TABLE "music" ADD CONSTRAINT "music_type_check" CHECK ("music"."type" IN ('OP', 'ED'));