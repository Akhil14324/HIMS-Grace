-- Read-only check of a HIMS database when sign-in fails. It changes nothing and returns no
-- password, secret or patient data. Run it in the Supabase SQL editor and copy the whole result.
SELECT '1 migration' AS section, migration_name AS item,
       CASE WHEN rolled_back_at IS NOT NULL THEN 'rolled back' WHEN finished_at IS NULL THEN 'NOT FINISHED' ELSE 'applied' END AS detail
  FROM _prisma_migrations
UNION ALL
SELECT '2 totals', t.item, t.detail FROM (
  SELECT 'users' AS item, count(*)::text AS detail FROM "user"
  UNION ALL SELECT 'roles', count(*)::text FROM role
  UNION ALL SELECT 'permissions', count(*)::text FROM permission
  UNION ALL SELECT 'role permissions', count(*)::text FROM role_permission
  UNION ALL SELECT 'services with a department', count(*)::text FROM service_department
) t
UNION ALL
SELECT '3 account', u."employeeId",
       u.status::text
       || ', password ' || CASE WHEN EXISTS (SELECT 1 FROM account a WHERE a."userId" = u.id AND a.password IS NOT NULL) THEN 'set' ELSE 'MISSING' END
       || CASE WHEN u."mustChangePassword" THEN ', must change password' ELSE '' END
       || CASE WHEN u."twoFactorEnabled" THEN ', authenticator on' ELSE '' END
       || ', last sign-in ' || coalesce(to_char(u."lastLoginAt", 'YYYY-MM-DD HH24:MI'), 'never')
       || ', roles: ' || coalesce((SELECT string_agg(r.code || CASE WHEN ur."pendingApproval" THEN ' (awaiting approval)' ELSE '' END, ', ')
                                     FROM user_role ur JOIN role r ON r.id = ur."roleId"
                                    WHERE ur."userId" = u.id AND ur."revokedAt" IS NULL), 'none')
  FROM "user" u
 WHERE u."lastLoginAt" IS NOT NULL
    OR EXISTS (SELECT 1 FROM user_role ur JOIN role r ON r.id = ur."roleId"
                WHERE ur."userId" = u.id AND ur."revokedAt" IS NULL AND r.code IN ('SUPER_ADMIN', 'HOSPITAL_ADMIN'))
UNION ALL
SELECT '4 sign-ins, last 24 hours', action || ' ' || outcome || coalesce(' (' || (metadata ->> 'reason') || ')', ''),
       count(*) || ' times, latest ' || to_char(max("occurredAt"), 'YYYY-MM-DD HH24:MI')
  FROM audit_log
 WHERE action LIKE 'auth.%' AND "occurredAt" > now() - interval '24 hours'
 GROUP BY action, outcome, metadata ->> 'reason'
 ORDER BY 1, 2;
