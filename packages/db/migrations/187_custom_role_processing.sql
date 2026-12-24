-- Deciding a custom role request first claims it as PROCESSING, so that two officers
-- cannot create the same Discord role. The original constraint rejected that status,
-- which made every approval and every decline fail.
ALTER TABLE custom_role_requests DROP CONSTRAINT IF EXISTS custom_role_requests_status_check;
ALTER TABLE custom_role_requests ADD CONSTRAINT custom_role_requests_status_check
  CHECK (status IN ('PENDING','PROCESSING','APPROVED','DECLINED','CANCELLED'));
