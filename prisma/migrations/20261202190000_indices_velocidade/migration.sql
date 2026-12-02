-- Velocidade (Wellington, 2026-12-02: "deixar mais leve e mais rápido"): índices para as consultas que mais pesam no banco
-- (pg_stat_statements de 2026-12-02). Só acrescentam índices; nenhum dado muda.

-- Fila: cancelar/atualizar os envios de um lead (até 6 s hoje, varria a fila inteira)
CREATE INDEX IF NOT EXISTS "Job_leadId_type_status_idx" ON "Job" ("leadId", "type", "status");

-- Leads: funil por funil, os mais novos, por dono e por SDR
CREATE INDEX IF NOT EXISTS "Lead_pipelineId_idx" ON "Lead" ("pipelineId");
CREATE INDEX IF NOT EXISTS "Lead_createdAt_idx" ON "Lead" ("createdAt");
CREATE INDEX IF NOT EXISTS "Lead_ownerId_idx" ON "Lead" ("ownerId");
CREATE INDEX IF NOT EXISTS "Lead_sdrId_idx" ON "Lead" ("sdrId");

-- Conversas: a última mensagem de cada lead num canal
CREATE INDEX IF NOT EXISTS "Message_channel_leadId_createdAt_idx" ON "Message" ("channel", "leadId", "createdAt");

-- Tarefas vencidas (avisos a cada 15 s em toda tela aberta) e tarefas do lead/da pessoa
CREATE INDEX IF NOT EXISTS "Task_doneAt_dueAt_idx" ON "Task" ("doneAt", "dueAt");
CREATE INDEX IF NOT EXISTS "Task_leadId_idx" ON "Task" ("leadId");
CREATE INDEX IF NOT EXISTS "Task_userId_idx" ON "Task" ("userId");

-- Agenda e reuniões do lead
CREATE INDEX IF NOT EXISTS "Meeting_leadId_idx" ON "Meeting" ("leadId");
CREATE INDEX IF NOT EXISTS "Meeting_startsAt_idx" ON "Meeting" ("startsAt");

-- Automações da etapa e login
CREATE INDEX IF NOT EXISTS "AutomationRule_stageId_idx" ON "AutomationRule" ("stageId");
CREATE INDEX IF NOT EXISTS "Session_userId_idx" ON "Session" ("userId");
