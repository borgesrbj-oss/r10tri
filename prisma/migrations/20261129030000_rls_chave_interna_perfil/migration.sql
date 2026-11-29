-- O Prisma inclui a chave primária no SELECT e no RETURNING dos perfis
-- mesmo quando a consulta seleciona apenas as colunas do treino.
GRANT SELECT ("id") ON public."AthleteProfile" TO gotri_scoped_reader, gotri_scoped_writer;
