# Backup cifrado sem contratar armazenamento

O PostgreSQL do Railway gera um dump lógico em uma conexão SSH autenticada. O computador que recebe o fluxo usa age para gravar um arquivo cifrado em uma pasta privada fora do projeto. O backup não abre uma porta pública no PostgreSQL. Para executar diariamente, use o Agendador de Tarefas do Windows na mesma conta que configura o SSH. O computador, a conexão à internet e o Railway precisam estar disponíveis. [Railway SSH](https://docs.railway.com/cli/ssh) · [age](https://github.com/FiloSottile/age)

## Configuração

1. Autorize a CLI oficial do Railway com `railway login`. Configure um alias SSH para o serviço **Postgres** do ambiente correto. A CLI permite gerar esse alias com `railway ssh config`. A primeira conexão interativa deve registrar a chave SSH no Railway e verificar a identidade do destino. As execuções automáticas usam SSH sem interação. [Comandos da CLI](https://docs.railway.com/cli)
2. Instale o **age** da distribuição oficial. Gere uma chave com `age-keygen -o chave-backup-gotri.txt` fora do projeto e em um local privado. Copie apenas o destinatário público, que começa com `age1`, para a configuração do backup. Guarde uma cópia da chave privada separada dos backups para restaurar os dados depois.
3. No ambiente do agendamento, defina `BACKUP_SSH_ALIAS`, `BACKUP_AGE_RECIPIENT`, `BACKUP_OUTPUT_DIR` e, se o programa não estiver no PATH, `BACKUP_AGE_BINARY` com o caminho do executável. O destino deve ser absoluto, privado e fora do repositório. Se o agendamento executar uma cópia independente do script, informe em `BACKUP_REPOSITORY_DIR` o diretório do projeto para manter a proteção contra gravação dentro dele.
4. Execute `npm run db:backup-local` no diretório do Gotri e confirme que o arquivo `.pgdump.age` apareceu. Configure a tarefa diária para chamar o mesmo comando com as mesmas variáveis. Um arquivo final só aparece após a conclusão do dump, da conexão e da criptografia.

Defina a retenção acompanhando o tamanho da pasta. O script mantém as cópias já produzidas. O agendamento local fica sem efeito enquanto o computador estiver desligado.

Em instalações com o tipo de logon **Interativo**, mantenha a sessão do Windows aberta. Se o Railway trocar a chave do servidor SSH, a próxima tarefa falhará até que o acesso seja validado novamente. A tarefa deixa as cópias anteriores disponíveis.

## Conferência de restauração

Em um ambiente local, instale o `pg_restore` da mesma versão principal ou de uma versão mais recente que a do dump. Escolha um banco vazio e isolado. Decifre a cópia com a chave privada em uma pasta protegida, inspecione o índice e restaure em uma única transação.

```text
age -d -i chave-backup-gotri.txt -o restauracao.pgdump arquivo.pgdump.age
pg_restore --list restauracao.pgdump
pg_restore --single-transaction --exit-on-error --no-owner --no-privileges --dbname gotri_restore restauracao.pgdump
```

Verifique as tabelas e amostras dos registros no banco de teste antes de considerar o backup restaurável. Ao concluir, trate qualquer arquivo decifrado como dado privado. [Documentação de pg_restore](https://www.postgresql.org/docs/16/app-pgrestore.html)
