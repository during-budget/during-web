CREATE TYPE "public"."boundary_strategy_type" AS ENUM('dayOfMonth');--> statement-breakpoint
CREATE TYPE "public"."category_type" AS ENUM('expense', 'income');--> statement-breakpoint
CREATE TYPE "public"."goal_type" AS ENUM('fixed', 'tracksActual');--> statement-breakpoint
CREATE TYPE "public"."transaction_status" AS ENUM('planned', 'actual');--> statement-breakpoint
CREATE TABLE "auth_account" (
	"user_id" text NOT NULL,
	"type" text NOT NULL,
	"provider" text NOT NULL,
	"provider_account_id" text NOT NULL,
	"refresh_token" text,
	"access_token" text,
	"expires_at" integer,
	"token_type" text,
	"scope" text,
	"id_token" text,
	"session_state" text,
	CONSTRAINT "auth_account_provider_provider_account_id_pk" PRIMARY KEY("provider","provider_account_id")
);
--> statement-breakpoint
CREATE TABLE "auth_session" (
	"session_token" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"expires" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"email" text,
	"email_verified" timestamp with time zone,
	"image" text,
	"timezone" text DEFAULT 'Asia/Seoul' NOT NULL,
	"week_starts_on" smallint DEFAULT 0 NOT NULL,
	CONSTRAINT "auth_user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "auth_verification_token" (
	"identifier" text NOT NULL,
	"token" text NOT NULL,
	"expires" timestamp with time zone NOT NULL,
	CONSTRAINT "auth_verification_token_identifier_token_pk" PRIMARY KEY("identifier","token")
);
--> statement-breakpoint
CREATE TABLE "account" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"currency" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "budget_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"strategy_type" "boundary_strategy_type" DEFAULT 'dayOfMonth' NOT NULL,
	"anchor_day" smallint,
	"expense_goal" bigint DEFAULT 0 NOT NULL,
	"income_goal" bigint DEFAULT 0 NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_rule_day_of_month_anchor" CHECK ("budget_rule"."strategy_type" <> 'dayOfMonth' OR ("budget_rule"."anchor_day" IS NOT NULL AND "budget_rule"."anchor_day" BETWEEN 1 AND 31))
);
--> statement-breakpoint
CREATE TABLE "category" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"emoji" text NOT NULL,
	"type" "category_type" NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"sort_order" integer NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "category_goal_override" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"cycle_key" text NOT NULL,
	"category_id" uuid NOT NULL,
	"goal_type" "goal_type" NOT NULL,
	"amount" bigint,
	CONSTRAINT "category_goal_override_key_shape" CHECK ("category_goal_override"."cycle_key" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
	CONSTRAINT "category_goal_override_amount_matches_type" CHECK (("category_goal_override"."goal_type" = 'fixed' AND "category_goal_override"."amount" IS NOT NULL) OR ("category_goal_override"."goal_type" = 'tracksActual' AND "category_goal_override"."amount" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "category_goal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"budget_rule_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"goal_type" "goal_type" NOT NULL,
	"amount" bigint,
	CONSTRAINT "category_goal_amount_matches_type" CHECK (("category_goal"."goal_type" = 'fixed' AND "category_goal"."amount" IS NOT NULL) OR ("category_goal"."goal_type" = 'tracksActual' AND "category_goal"."amount" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "category_template" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"emoji" text NOT NULL,
	"type" "category_type" NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"sort_order" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cycle_override" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"cycle_key" text NOT NULL,
	"expense_goal" bigint,
	"income_goal" bigint,
	CONSTRAINT "cycle_override_key_shape" CHECK ("cycle_override"."cycle_key" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
);
--> statement-breakpoint
CREATE TABLE "payment_method" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"emoji" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transaction" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"status" "transaction_status" NOT NULL,
	"amount" bigint NOT NULL,
	"date" date NOT NULL,
	"title" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"memo" text DEFAULT '' NOT NULL,
	"payment_method_id" uuid,
	"linked_transaction_id" uuid,
	"over_amount" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transaction_linked_transaction_id_unique" UNIQUE("linked_transaction_id"),
	CONSTRAINT "transaction_amount_non_negative" CHECK ("transaction"."amount" >= 0),
	CONSTRAINT "transaction_over_amount_requires_link" CHECK ("transaction"."over_amount" IS NULL OR "transaction"."linked_transaction_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "auth_account" ADD CONSTRAINT "auth_account_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_session" ADD CONSTRAINT "auth_session_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_rule" ADD CONSTRAINT "budget_rule_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category" ADD CONSTRAINT "category_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_goal_override" ADD CONSTRAINT "category_goal_override_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_goal_override" ADD CONSTRAINT "category_goal_override_category_id_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."category"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_goal" ADD CONSTRAINT "category_goal_budget_rule_id_budget_rule_id_fk" FOREIGN KEY ("budget_rule_id") REFERENCES "public"."budget_rule"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_goal" ADD CONSTRAINT "category_goal_category_id_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."category"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_template" ADD CONSTRAINT "category_template_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cycle_override" ADD CONSTRAINT "cycle_override_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_method" ADD CONSTRAINT "payment_method_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_category_id_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."category"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_payment_method_id_payment_method_id_fk" FOREIGN KEY ("payment_method_id") REFERENCES "public"."payment_method"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_linked_transaction_id_transaction_id_fk" FOREIGN KEY ("linked_transaction_id") REFERENCES "public"."transaction"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_one_default_per_user" ON "account" USING btree ("user_id") WHERE "account"."is_default";--> statement-breakpoint
CREATE INDEX "account_user_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "budget_rule_account_effective_idx" ON "budget_rule" USING btree ("account_id","effective_from");--> statement-breakpoint
CREATE INDEX "category_account_idx" ON "category" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "category_goal_override_uq" ON "category_goal_override" USING btree ("account_id","cycle_key","category_id");--> statement-breakpoint
CREATE UNIQUE INDEX "category_goal_rule_category_uq" ON "category_goal" USING btree ("budget_rule_id","category_id");--> statement-breakpoint
CREATE INDEX "category_template_user_idx" ON "category_template" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cycle_override_account_cycle_uq" ON "cycle_override" USING btree ("account_id","cycle_key");--> statement-breakpoint
CREATE INDEX "payment_method_account_idx" ON "payment_method" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "transaction_account_date_idx" ON "transaction" USING btree ("account_id","date");--> statement-breakpoint
CREATE INDEX "transaction_category_idx" ON "transaction" USING btree ("category_id");