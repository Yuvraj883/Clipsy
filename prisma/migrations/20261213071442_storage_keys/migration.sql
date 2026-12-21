/*
  Warnings:

  - You are about to drop the column `outputPath` on the `Clip` table. All the data in the column will be lost.
  - You are about to drop the column `localPath` on the `SourceVideo` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "AppSetting" ADD COLUMN     "workerHeartbeatAt" TIMESTAMP(3),
ADD COLUMN     "workerReportJson" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Clip" DROP COLUMN "outputPath",
ADD COLUMN     "outputKey" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "renderedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "SourceVideo" DROP COLUMN "localPath",
ADD COLUMN     "sourceDeletedAt" TIMESTAMP(3),
ADD COLUMN     "sourceKey" TEXT NOT NULL DEFAULT '';
