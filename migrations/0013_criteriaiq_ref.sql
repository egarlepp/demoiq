ALTER TABLE "products" ADD COLUMN "criteriaiq_ref" text;--> statement-breakpoint
CREATE UNIQUE INDEX "products_criteriaiq_ref_uq" ON "products" USING btree ("criteriaiq_ref");