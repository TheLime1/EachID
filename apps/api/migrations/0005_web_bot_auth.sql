CREATE TABLE "bot_signing_keys" (
	"id" text PRIMARY KEY NOT NULL,
	"wrapped_key" text NOT NULL,
	"wrap_iv" text NOT NULL,
	"ciphertext" text NOT NULL,
	"data_iv" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
