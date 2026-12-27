-- Copied from the app (0038_search_fold): the fold indexes below need it.
CREATE OR REPLACE FUNCTION "search_fold"("value" text) RETURNS text
	LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
	AS $$ SELECT btrim(regexp_replace(regexp_replace(lower(translate(normalize("value", NFC),
		'ÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÑÒÓÔÕÖÙÚÛÜÝàáâãäåçèéêëìíîïñòóôõöùúûüýÿĀāĂăĄąĆćĈĉĊċČčĎďĒēĔĕĖėĘęĚěĜĝĞğĠġĢģĤĥĨĩĪīĬĭĮįİĴĵĶķĹĺĻļĽľŃńŅņŇňŌōŎŏŐőŔŕŖŗŘřŚśŜŝŞşŠšŢţŤťŨũŪūŬŭŮůŰűŲųŴŵŶŷŸŹźŻżŽžƠơƯưǍǎǏǐǑǒǓǔǕǖǗǘǙǚǛǜǞǟǠǡǦǧǨǩǪǫǬǭǰǴǵǸǹǺǻȀȁȂȃȄȅȆȇȈȉȊȋȌȍȎȏȐȑȒȓȔȕȖȗȘșȚțȞȟȦȧȨȩȪȫȬȭȮȯȰȱȲȳḀḁḂḃḄḅḆḇḈḉḊḋḌḍḎḏḐḑḒḓḔḕḖḗḘḙḚḛḜḝḞḟḠḡḢḣḤḥḦḧḨḩḪḫḬḭḮḯḰḱḲḳḴḵḶḷḸḹḺḻḼḽḾḿṀṁṂṃṄṅṆṇṈṉṊṋṌṍṎṏṐṑṒṓṔṕṖṗṘṙṚṛṜṝṞṟṠṡṢṣṤṥṦṧṨṩṪṫṬṭṮṯṰṱṲṳṴṵṶṷṸṹṺṻṼṽṾṿẀẁẂẃẄẅẆẇẈẉẊẋẌẍẎẏẐẑẒẓẔẕẖẗẘẙẠạẢảẤấẦầẨẩẪẫẬậẮắẰằẲẳẴẵẶặẸẹẺẻẼẽẾếỀềỂểỄễỆệỈỉỊịỌọỎỏỐốỒồỔổỖỗỘộỚớỜờỞởỠỡỢợỤụỦủỨứỪừỬửỮữỰựỲỳỴỵỶỷỸỹØøĐđŁłĦħı',
		'aaaaaaceeeeiiiinooooouuuuyaaaaaaceeeeiiiinooooouuuuyyaaaaaaccccccccddeeeeeeeeeegggggggghhiiiiiiiiijjkkllllllnnnnnnoooooorrrrrrssssssssttttuuuuuuuuuuuuwwyyyzzzzzzoouuaaiioouuuuuuuuuuaaaaggkkoooojggnnaaaaaaeeeeiiiioooorrrruuuusstthhaaeeooooooooyyaabbbbbbccddddddddddeeeeeeeeeeffgghhhhhhhhhhiiiikkkkkkllllllllmmmmmmnnnnnnnnoooooooopppprrrrrrrrssssssssssttttttttuuuuuuuuuuvvvvwwwwwwwwwwxxxxyyzzzzzzhtwyaaaaaaaaaaaaaaaaaaaaaaaaeeeeeeeeeeeeeeeeiiiioooooooooooooooooooooooouuuuuuuuuuuuuuyyyyyyyyooddllhhi')),
		'[\x27\x60\u00b4\u02bc\u2018\u2019]', '', 'g'),
		'[\x01-\x2f\x3a-\x40\x5b-\x60\x7b-\xbf\xd7\xf7\u2000-\u206f\u2190-\u2bff\u3000-\u303f\u30fb\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]+', ' ', 'g')) $$;--> statement-breakpoint
CREATE TABLE "artist_external_ids" (
	"artist_id" integer PRIMARY KEY NOT NULL,
	"animethemes_id" integer,
	"animethemes_slug" text,
	"mal_person_id" integer,
	"anilist_id" integer,
	"anidb_id" integer,
	"ann_id" integer,
	"spotify_id" text,
	"musicbrainz_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "artist_external_link" (
	"id" serial PRIMARY KEY NOT NULL,
	"artist_id" integer NOT NULL,
	"site" text NOT NULL,
	"url" text NOT NULL,
	"type" text,
	"icon" text,
	"source" text
);
--> statement-breakpoint
CREATE TABLE "magazine_external_link" (
	"id" serial PRIMARY KEY NOT NULL,
	"magazine_id" integer NOT NULL,
	"site" text NOT NULL,
	"url" text NOT NULL,
	"type" text,
	"icon" text,
	"source" text
);
--> statement-breakpoint
CREATE TABLE "producer_external_link" (
	"id" serial PRIMARY KEY NOT NULL,
	"producer_id" integer NOT NULL,
	"site" text NOT NULL,
	"url" text NOT NULL,
	"type" text,
	"icon" text,
	"source" text
);
--> statement-breakpoint
CREATE TABLE "staff_external_link" (
	"id" serial PRIMARY KEY NOT NULL,
	"staff_id" integer NOT NULL,
	"site" text NOT NULL,
	"url" text NOT NULL,
	"type" text,
	"icon" text,
	"source" text
);
--> statement-breakpoint
CREATE TABLE "artist_media" (
	"id" serial PRIMARY KEY NOT NULL,
	"artist_id" integer NOT NULL,
	"media_type" text NOT NULL,
	"src" text NOT NULL,
	"size" text,
	"source" text,
	"priority" integer DEFAULT 100 NOT NULL,
	"duplicate_of" integer
);
--> statement-breakpoint
CREATE TABLE "news_article" (
	"id" serial PRIMARY KEY NOT NULL,
	"story_id" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"standfirst" text NOT NULL,
	"body" jsonb NOT NULL,
	"language" text DEFAULT 'en' NOT NULL,
	"composed_by" text NOT NULL,
	"model_name" text,
	"check_flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"doubts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"approved_via" text,
	"approved_by" text,
	CONSTRAINT "news_article_story_language_unique" UNIQUE("story_id","language"),
	CONSTRAINT "news_article_status_check" CHECK ("news_article"."status" IN ('draft', 'published', 'discarded')),
	CONSTRAINT "news_article_composed_by_check" CHECK ("news_article"."composed_by" IN ('model', 'template', 'person')),
	CONSTRAINT "news_article_model_name_check" CHECK ("news_article"."composed_by" <> 'model' OR "news_article"."model_name" IS NOT NULL),
	CONSTRAINT "news_article_slug_check" CHECK ("news_article"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "news_article_body_check" CHECK (jsonb_typeof("news_article"."body") = 'array'),
	CONSTRAINT "news_article_check_flags_check" CHECK (jsonb_typeof("news_article"."check_flags") = 'array'),
	CONSTRAINT "news_article_doubts_check" CHECK (jsonb_typeof("news_article"."doubts") = 'array'),
	CONSTRAINT "news_article_approved_via_check" CHECK ("news_article"."approved_via" IN ('person', 'system')),
	CONSTRAINT "news_article_published_check" CHECK ("news_article"."status" <> 'published'
        OR ("news_article"."published_at" IS NOT NULL AND "news_article"."approved_at" IS NOT NULL AND "news_article"."approved_via" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "news_signal" (
	"id" serial PRIMARY KEY NOT NULL,
	"source_id" text NOT NULL,
	"source_name" text NOT NULL,
	"url" text NOT NULL,
	"title" text NOT NULL,
	"published_at" timestamp with time zone,
	"facts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"story_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "news_signal_url_unique" UNIQUE("url"),
	CONSTRAINT "news_signal_url_check" CHECK ("news_signal"."url" ~ '^https?://'),
	CONSTRAINT "news_signal_title_check" CHECK (length("news_signal"."title") <= 500),
	CONSTRAINT "news_signal_facts_check" CHECK (jsonb_typeof("news_signal"."facts") = 'object'
        AND octet_length("news_signal"."facts"::text) <= 8192)
);
--> statement-breakpoint
CREATE TABLE "news_story" (
	"id" serial PRIMARY KEY NOT NULL,
	"type" text DEFAULT 'other' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "news_story_type_check" CHECK ("news_story"."type" IN ('announcement', 'date', 'trailer', 'cast', 'music',
        'interview', 'obituary', 'industry', 'other'))
);
--> statement-breakpoint
CREATE TABLE "news_story_entity" (
	"story_id" integer NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" integer NOT NULL,
	"confidence" real NOT NULL,
	"is_main" boolean DEFAULT false NOT NULL,
	CONSTRAINT "news_story_entity_story_id_entity_type_entity_id_pk" PRIMARY KEY("story_id","entity_type","entity_id"),
	CONSTRAINT "news_story_entity_type_check" CHECK ("news_story_entity"."entity_type" IN ('anime', 'manga', 'character', 'staff',
        'producer', 'magazine', 'music')),
	CONSTRAINT "news_story_entity_confidence_check" CHECK ("news_story_entity"."confidence" BETWEEN 0 AND 1)
);
--> statement-breakpoint
CREATE TABLE "character_external_id" (
	"character_id" integer NOT NULL,
	"source" text NOT NULL,
	"value" text NOT NULL,
	CONSTRAINT "character_external_id_pk" PRIMARY KEY("character_id","source","value")
);
--> statement-breakpoint
CREATE TABLE "magazine_external_id" (
	"magazine_id" integer NOT NULL,
	"source" text NOT NULL,
	"value" text NOT NULL,
	CONSTRAINT "magazine_external_id_pk" PRIMARY KEY("magazine_id","source","value")
);
--> statement-breakpoint
CREATE TABLE "producer_external_id" (
	"producer_id" integer NOT NULL,
	"source" text NOT NULL,
	"value" text NOT NULL,
	CONSTRAINT "producer_external_id_pk" PRIMARY KEY("producer_id","source","value")
);
--> statement-breakpoint
CREATE TABLE "staff_external_id" (
	"staff_id" integer NOT NULL,
	"source" text NOT NULL,
	"value" text NOT NULL,
	CONSTRAINT "staff_external_id_pk" PRIMARY KEY("staff_id","source","value")
);
--> statement-breakpoint
CREATE TABLE "artist_fact" (
	"artist_id" integer NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"position" smallint DEFAULT 0 NOT NULL,
	"source" text NOT NULL,
	"details" jsonb,
	CONSTRAINT "artist_fact_pk" PRIMARY KEY("artist_id","kind","value"),
	CONSTRAINT "artist_fact_kind_check" CHECK ("artist_fact"."kind" IN ('occupation', 'genre', 'instrument', 'label', 'agency', 'award', 'alias'))
);
--> statement-breakpoint
CREATE TABLE "character_fact" (
	"character_id" integer NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"position" smallint DEFAULT 0 NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "character_fact_pk" PRIMARY KEY("character_id","kind","value"),
	CONSTRAINT "character_fact_kind_check" CHECK ("character_fact"."kind" IN ('occupation', 'affiliation', 'species', 'like', 'dislike', 'hobby', 'creator', 'first_appearance', 'alias'))
);
--> statement-breakpoint
CREATE TABLE "magazine_fact" (
	"magazine_id" integer NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"position" smallint DEFAULT 0 NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "magazine_fact_pk" PRIMARY KEY("magazine_id","kind","value"),
	CONSTRAINT "magazine_fact_kind_check" CHECK ("magazine_fact"."kind" IN ('founder', 'parent', 'owner', 'alias'))
);
--> statement-breakpoint
CREATE TABLE "producer_fact" (
	"producer_id" integer NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"position" smallint DEFAULT 0 NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "producer_fact_pk" PRIMARY KEY("producer_id","kind","value"),
	CONSTRAINT "producer_fact_kind_check" CHECK ("producer_fact"."kind" IN ('founder', 'parent', 'owner', 'alias'))
);
--> statement-breakpoint
CREATE TABLE "staff_fact" (
	"staff_id" integer NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"position" smallint DEFAULT 0 NOT NULL,
	"source" text NOT NULL,
	"details" jsonb,
	CONSTRAINT "staff_fact_pk" PRIMARY KEY("staff_id","kind","value"),
	CONSTRAINT "staff_fact_kind_check" CHECK ("staff_fact"."kind" IN ('occupation', 'education', 'agency', 'award', 'notable_work', 'hobby', 'alias'))
);
--> statement-breakpoint
CREATE TABLE "magazine" (
	"mal_id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"name_native" text,
	"publisher" text,
	"demographic" text,
	"established" text,
	"about" text,
	"website" text,
	"country" text
);
--> statement-breakpoint
CREATE TABLE "artist_member" (
	"group_id" integer NOT NULL,
	"member_id" integer NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "artist_member_pk" PRIMARY KEY("group_id","member_id"),
	CONSTRAINT "artist_member_distinct_check" CHECK ("artist_member"."group_id" <> "artist_member"."member_id")
);
--> statement-breakpoint
CREATE TABLE "person_tmdb" (
	"staff_id" integer PRIMARY KEY NOT NULL,
	"tmdb_id" integer,
	"imdb_id" text,
	"birthday" text,
	"deathday" text,
	"birthplace" text,
	"gender" text,
	"aliases" text[],
	"homepage" text,
	"biography" text,
	"fetched_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
DROP INDEX IF EXISTS "anime_title_synonym_title_trgm_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "artist_name_trgm_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "character_name_trgm_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "manga_title_trgm_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "manga_title_english_trgm_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "manga_title_japanese_trgm_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "manga_title_synonym_title_trgm_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "music_title_search_trgm_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "producer_title_title_trgm_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "staff_name_trgm_idx";--> statement-breakpoint
ALTER TABLE "artist" ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE "artist" ADD COLUMN "country" text;--> statement-breakpoint
ALTER TABLE "artist" ADD COLUMN "birthday" text;--> statement-breakpoint
ALTER TABLE "artist" ADD COLUMN "formed_date" date;--> statement-breakpoint
ALTER TABLE "artist" ADD COLUMN "formed_precision" text;--> statement-breakpoint
ALTER TABLE "artist" ADD COLUMN "name_native" text;--> statement-breakpoint
ALTER TABLE "artist" ADD COLUMN "death_date" text;--> statement-breakpoint
ALTER TABLE "artist" ADD COLUMN "active_from" integer;--> statement-breakpoint
ALTER TABLE "artist" ADD COLUMN "active_to" integer;--> statement-breakpoint
ALTER TABLE "artist" ADD COLUMN "merged_into" integer;--> statement-breakpoint
ALTER TABLE "character" ADD COLUMN "birthday" text;--> statement-breakpoint
ALTER TABLE "character" ADD COLUMN "hair_color" text;--> statement-breakpoint
ALTER TABLE "character" ADD COLUMN "eye_color" text;--> statement-breakpoint
ALTER TABLE "character" ADD COLUMN "is_safe" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "character_media" ADD COLUMN "duplicate_of" integer;--> statement-breakpoint
ALTER TABLE "staff_media" ADD COLUMN "duplicate_of" integer;--> statement-breakpoint
ALTER TABLE "producer" ADD COLUMN "website" text;--> statement-breakpoint
ALTER TABLE "producer" ADD COLUMN "country" text;--> statement-breakpoint
ALTER TABLE "producer" ADD COLUMN "name_native" text;--> statement-breakpoint
ALTER TABLE "producer" ADD COLUMN "headquarters" text;--> statement-breakpoint
ALTER TABLE "producer" ADD COLUMN "publisher" text;--> statement-breakpoint
ALTER TABLE "producer" ADD COLUMN "demographic" text;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "birthplace" text;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "blood_type" text;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "height" integer;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "name_native" text;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "death_date" text;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "active_from" integer;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "active_to" integer;--> statement-breakpoint
ALTER TABLE "artist_external_ids" ADD CONSTRAINT "artist_external_ids_artist_id_artist_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artist"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_external_link" ADD CONSTRAINT "artist_external_link_artist_id_artist_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artist"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "magazine_external_link" ADD CONSTRAINT "magazine_external_link_magazine_id_magazine_mal_id_fk" FOREIGN KEY ("magazine_id") REFERENCES "public"."magazine"("mal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "producer_external_link" ADD CONSTRAINT "producer_external_link_producer_id_producer_mal_id_fk" FOREIGN KEY ("producer_id") REFERENCES "public"."producer"("mal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_external_link" ADD CONSTRAINT "staff_external_link_staff_id_staff_mal_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("mal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_media" ADD CONSTRAINT "artist_media_artist_id_artist_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artist"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_media" ADD CONSTRAINT "artist_media_duplicate_of_artist_media_id_fk" FOREIGN KEY ("duplicate_of") REFERENCES "public"."artist_media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "news_article" ADD CONSTRAINT "news_article_story_id_news_story_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."news_story"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "news_signal" ADD CONSTRAINT "news_signal_story_id_news_story_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."news_story"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "news_story_entity" ADD CONSTRAINT "news_story_entity_story_id_news_story_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."news_story"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_external_id" ADD CONSTRAINT "character_external_id_character_id_character_mal_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."character"("mal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "magazine_external_id" ADD CONSTRAINT "magazine_external_id_magazine_id_magazine_mal_id_fk" FOREIGN KEY ("magazine_id") REFERENCES "public"."magazine"("mal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "producer_external_id" ADD CONSTRAINT "producer_external_id_producer_id_producer_mal_id_fk" FOREIGN KEY ("producer_id") REFERENCES "public"."producer"("mal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_external_id" ADD CONSTRAINT "staff_external_id_staff_id_staff_mal_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("mal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_fact" ADD CONSTRAINT "artist_fact_artist_id_artist_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artist"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_fact" ADD CONSTRAINT "character_fact_character_id_character_mal_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."character"("mal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "magazine_fact" ADD CONSTRAINT "magazine_fact_magazine_id_magazine_mal_id_fk" FOREIGN KEY ("magazine_id") REFERENCES "public"."magazine"("mal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "producer_fact" ADD CONSTRAINT "producer_fact_producer_id_producer_mal_id_fk" FOREIGN KEY ("producer_id") REFERENCES "public"."producer"("mal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_fact" ADD CONSTRAINT "staff_fact_staff_id_staff_mal_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("mal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_member" ADD CONSTRAINT "artist_member_group_id_artist_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."artist"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_member" ADD CONSTRAINT "artist_member_member_id_artist_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."artist"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_tmdb" ADD CONSTRAINT "person_tmdb_staff_id_staff_mal_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("mal_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "artist_external_link_artist_id_url_unique" ON "artist_external_link" USING btree ("artist_id","url");--> statement-breakpoint
CREATE UNIQUE INDEX "magazine_external_link_magazine_id_url_unique" ON "magazine_external_link" USING btree ("magazine_id","url");--> statement-breakpoint
CREATE UNIQUE INDEX "producer_external_link_producer_id_url_unique" ON "producer_external_link" USING btree ("producer_id","url");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_external_link_staff_id_url_unique" ON "staff_external_link" USING btree ("staff_id","url");--> statement-breakpoint
CREATE INDEX "artist_media_artist_id_type_priority_idx" ON "artist_media" USING btree ("artist_id","media_type","priority");--> statement-breakpoint
CREATE UNIQUE INDEX "artist_media_entity_type_src_unique" ON "artist_media" USING btree ("artist_id","media_type","src");--> statement-breakpoint
CREATE INDEX "artist_media_duplicate_of_idx" ON "artist_media" USING btree ("duplicate_of") WHERE "artist_media"."duplicate_of" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "news_article_published_idx" ON "news_article" USING btree ("published_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "news_article"."status" = 'published';--> statement-breakpoint
CREATE INDEX "news_signal_story_idx" ON "news_signal" USING btree ("story_id");--> statement-breakpoint
CREATE INDEX "news_story_entity_target_idx" ON "news_story_entity" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "character_external_id_source_value_idx" ON "character_external_id" USING btree ("source","value");--> statement-breakpoint
CREATE INDEX "magazine_external_id_source_value_idx" ON "magazine_external_id" USING btree ("source","value");--> statement-breakpoint
CREATE INDEX "producer_external_id_source_value_idx" ON "producer_external_id" USING btree ("source","value");--> statement-breakpoint
CREATE INDEX "staff_external_id_source_value_idx" ON "staff_external_id" USING btree ("source","value");--> statement-breakpoint
CREATE INDEX "magazine_name_fold_trgm_idx" ON "magazine" USING gin (search_fold("name") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "artist_member_member_id_idx" ON "artist_member" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "person_tmdb_fetched_at_idx" ON "person_tmdb" USING btree ("fetched_at");--> statement-breakpoint
ALTER TABLE "artist" ADD CONSTRAINT "artist_merged_into_artist_id_fk" FOREIGN KEY ("merged_into") REFERENCES "public"."artist"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_media" ADD CONSTRAINT "character_media_duplicate_of_character_media_id_fk" FOREIGN KEY ("duplicate_of") REFERENCES "public"."character_media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_media" ADD CONSTRAINT "staff_media_duplicate_of_staff_media_id_fk" FOREIGN KEY ("duplicate_of") REFERENCES "public"."staff_media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "anime_title_fold_trgm_idx" ON "anime" USING gin (search_fold("title") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "anime_title_english_fold_trgm_idx" ON "anime" USING gin (search_fold("title_english") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "anime_title_japanese_fold_trgm_idx" ON "anime" USING gin (search_fold("title_japanese") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "anime_title_synonym_title_fold_trgm_idx" ON "anime_title_synonym" USING gin (search_fold("title") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "artist_name_fold_trgm_idx" ON "artist" USING gin (search_fold("name") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "artist_merged_into_idx" ON "artist" USING btree ("merged_into") WHERE "artist"."merged_into" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "artist_merged_name_fold_idx" ON "artist" USING gin (search_fold("name") gin_trgm_ops) WHERE "artist"."merged_into" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "artist_merged_native_fold_idx" ON "artist" USING gin (search_fold("name_native") gin_trgm_ops) WHERE "artist"."merged_into" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "character_safe_mal_id_idx" ON "character" USING btree ("mal_id") WHERE "character"."is_safe" AND "character"."name" NOT LIKE 'Personaje %';--> statement-breakpoint
CREATE INDEX "character_name_fold_trgm_idx" ON "character" USING gin (search_fold("name") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "manga_title_fold_trgm_idx" ON "manga" USING gin (search_fold("title") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "manga_title_english_fold_trgm_idx" ON "manga" USING gin (search_fold("title_english") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "manga_title_japanese_fold_trgm_idx" ON "manga" USING gin (search_fold("title_japanese") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "manga_title_synonym_title_fold_trgm_idx" ON "manga_title_synonym" USING gin (search_fold("title") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "anime_media_src_idx" ON "anime_media" USING btree ("src");--> statement-breakpoint
CREATE INDEX "character_media_duplicate_of_idx" ON "character_media" USING btree ("duplicate_of") WHERE "character_media"."duplicate_of" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "staff_media_duplicate_of_idx" ON "staff_media" USING btree ("duplicate_of") WHERE "staff_media"."duplicate_of" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "music_title_fold_trgm_idx" ON "music" USING gin (replace(search_fold("title"), ' ', '') gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "producer_title_title_fold_trgm_idx" ON "producer_title" USING gin (search_fold("title") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "staff_name_fold_trgm_idx" ON "staff" USING gin (search_fold("name") gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "artist" ADD CONSTRAINT "artist_merged_into_differs" CHECK ("artist"."merged_into" <> "artist"."id");