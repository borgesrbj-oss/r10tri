UPDATE public."User"
SET "blockedAt" = COALESCE("blockedAt", CURRENT_TIMESTAMP),
    "mustChangePassword" = true
WHERE role = 'admin' AND name = 'Administração Gotri (ativação pendente)';
