CREATE TABLE "miruro_title" (
	"id" serial PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"slug" text NOT NULL,
	"anilist_id" integer NOT NULL,
	"mal_id" integer,
	"sub_count" integer NOT NULL,
	"dub_count" integer NOT NULL,
	"domain" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "miruro_title_token_unique" ON "miruro_title" USING btree ("token");--> statement-breakpoint
CREATE UNIQUE INDEX "miruro_title_anilist_id_unique" ON "miruro_title" USING btree ("anilist_id");