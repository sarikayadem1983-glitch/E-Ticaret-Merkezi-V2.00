-- FKC-01: a tenant with FaturaKes Cloud; down.sql must refuse and change nothing.
UPDATE tenants SET faturakes_plan = 'fk-trial' WHERE id = (SELECT id FROM tenants ORDER BY created_at LIMIT 1);
