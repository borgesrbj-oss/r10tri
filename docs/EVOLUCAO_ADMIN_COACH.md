# Evolução da Área do Coach e da Administração

## Operação

- A conta Admin abre `/admin`. Coach e Atleta seguem com áreas próprias e a seleção do login é conferida pelo servidor.
- O Admin cadastra, edita, bloqueia, desbloqueia e arquiva coaches. O arquivamento encerra vínculos e convites do coach. Planos e registros dos atletas são preservados.
- No painel do coach, o cadastro de uma nova conta gera um link de uso único por 48 horas. Com o telefone informado, o botão abre o WhatsApp com a mensagem pronta. Após enviar a mensagem, o coach pode registrar o envio no painel. O atleta cria uma senha para ativar a conta e o vínculo.
- O atleta com conta existente recebe o convite na própria área e confirma o vínculo por lá. A triagem pode ser preenchida pelo atleta ou pelo coach. A ficha mostra a autoria e a data da última alteração após a migração.
- O interruptor na ficha do atleta autoriza a geração do próprio plano. Ele começa desligado para todos, inclusive para vínculos existentes. Se houver mais de um vínculo ativo, uma autorização de qualquer coach ativo é suficiente. Revogar uma autorização altera apenas o vínculo do coach que a concedeu. A triagem, o registro de atividades e os downloads continuam disponíveis.
- A aba **Calendário** da ficha do atleta permite baixar uma sessão ou selecionar plano, formato e intervalo de semanas. Preencha apenas a semana inicial para baixar uma semana. Campos de semana vazios exportam o plano inteiro. FIT, TCX e ZWO disponíveis conforme a modalidade.

## Primeiro acesso do Admin

1. Aplique as migrações com `npm run db:migrate` depois de preparar um backup restaurável do banco de destino.
2. Defina `ADMIN_EMAIL` e `ADMIN_INITIAL_PASSWORD` no ambiente privado do comando de inicialização. A senha do Admin precisa ter pelo menos 8 caracteres e até 72 bytes. Se o e-mail pertencer ao coach que está sendo transferido, defina também `ADMIN_PREVIOUS_COACH_USERNAME` e `ADMIN_PREVIOUS_COACH_NEW_EMAIL`.
3. Execute `npm run db:bootstrap-admin` uma vez no mesmo ambiente do banco. O script confere o identificador do coach e se o novo endereço está disponível. A transferência, a revogação das sessões e a criação do Admin acontecem na mesma transação. Se o endereço já foi reservado para uma conta Admin pendente após a troca do coach, o comando ativa essa mesma conta e exige a troca da senha inicial. Executá-lo novamente preserva as credenciais de um Admin já ativado.
4. Entre pela opção **Admin** e escolha uma nova senha. O serviço grava somente o hash bcrypt. Retire a senha inicial e as variáveis de transferência do ambiente após a criação.

Em produção, use as **Variables** privadas do serviço ou de um processo de inicialização equivalente. Em uma instalação que ainda usa `BOOTSTRAP_COACH_EMAIL`, revise a configuração do predeploy na mesma janela da transferência. O bootstrap do coach exige que o e-mail configurado corresponda à conta. Se o bootstrap do coach não for mais necessário, retire a configuração completa dele. Se continuar em uso, alinhe o endereço. A troca de e-mail preserva a senha vigente do coach e encerra suas sessões já abertas.

## Referência de corrida

No teste de 3 km, a entrada é o tempo total `mm:ss`. A velocidade é a distância dividida pelo tempo em minutos. O VDOT é estimado pelas equações de custo de oxigênio e fração sustentável de Daniels/Gilbert. O sistema estima um ritmo equivalente a 60 minutos e aplica as faixas operacionais de corrida que já existiam. A FC de limiar no modo por zonas e o pace de limiar informado mantêm suas prioridades. O VDOT e a estimativa aparecem na ficha do coach. [Daniels’ Running Formula](https://us.humankinetics.com/products/daniels-running-formula-4th-edition)

O relatório científico e os exemplos da periodização atual estão em [Auditoria científica](AUDITORIA_CIENTIFICA_2026.md) e [Validação do gerador de triatlo](VALIDACAO_GERADOR_TRIATLO.md).

## Verificação e publicação

- `npm test`, `npm run typecheck`, `npm run lint` e `npm run build`.
- Com PostgreSQL local isolado e o app local rodando, use `npm run test:admin`, `npm run test:coach` e `npm run test:integracao`. Configure `INTEGRATION_SMOKE_BASE` para a origem local e `DATABASE_URL` para `r10tri_test` ou `r10tri_ci`. O comando `npm run test:rls` verifica o isolamento diretamente no PostgreSQL, inclusive na reutilização da conexão.
- Em Chrome e Safari, confira os três perfis no desktop e no iPhone. Verifique troca obrigatória, conta bloqueada, convites novos e expirados, geração com permissão ligada e desligada e download. No iPhone, confira também a abertura do WhatsApp e o arquivo salvo em Downloads.
- Os downloads, a consulta do calendário, a listagem de treinos da API e a leitura do histórico de peso já usam políticas por linha no PostgreSQL. Geração de plano, criação manual, exclusão de plano e gravação de treinos durante a publicação do coach também usam a proteção. As funções operam sem acesso a credenciais e recebem a identidade validada do usuário dentro de cada transação. As demais rotas ainda dependem das verificações do servidor. A expansão das políticas e a separação completa da conta de migração continuam pendentes. As migrações de isolamento exigem que o operador possa criar funções de banco e conceder a participação à conexão da aplicação.
- A alternativa sem assinatura adicional é o [backup local cifrado](BACKUP_LOCAL.md). Antes de publicar migrações de acesso, confirme a restauração em um banco separado.
