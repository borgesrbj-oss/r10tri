# Calculus no Gotri

## Uso

O coach abre **Calculus**, seleciona um atleta com vínculo ativo e registra um teste de corrida. A avaliação fica no histórico com data, autor e versão. O coach pode simular ritmos, aprovar zonas no perfil, gerar uma sessão por protocolo ou configurar a periodização. O teste registra **VDOT estimado**. A avaliação inicial e a calculadora usam o **VO₂ extrapolado** das respectivas abas.

Em **Prescrição e periodização**, o coach pode conferir a prévia e salvar um rascunho. **Revisar rascunho** abre o editor do Gotri com a proposta selecionada. O coach pode revisar, mover, editar, cancelar e publicar pelo fluxo habitual. Quando já existe uma corrida na mesma data, a publicação exige resolver o conflito. Os treinos realizados ficam protegidos pelo editor existente.

O painel **Permissões do Calculus** fica na ficha do atleta e no Calculus do coach. O acesso do atleta começa bloqueado. Quando autorizado, ele pode registrar testes, consultar resultados e simular. Testes, zonas, histórico, simulação, sessão e plano têm controles independentes. Por padrão, o coach aprova zonas oficiais e cria rascunhos. Autorizações adicionais podem permitir ao atleta atualizar suas zonas com um teste elegível ou encaminhar uma proposta à revisão do coach. A aprovação final da proposta e a publicação no calendário são operações do coach. Quando há vários vínculos ativos, as permissões de leitura e cálculo exigem concordância entre eles. O envio de proposta pelo atleta exige um coach ativo inequívoco.

## Arquitetura e arquivos

| Arquivo ou grupo | Alteração |
| --- | --- |
| `lib/calculus-math.ts` | Protocolos de corrida, classificação, referência VDOT, zonas, piso de locomoção, ritmo, velocidade crítica, VO₂ extrapolado e previsão. |
| `lib/calculus-plan.ts`, `lib/calculus-tables.ts` | Tabelas numéricas, seleção de protocolos, calendário de 4–24 semanas, fases, teto e progressão do volume, critérios de dias, alocação por sessão e blocos estruturados. |
| `lib/calculus-input.ts`, `lib/calculus-service.ts`, `app/api/calculus/route.ts` | Validação, histórico, permissão por vínculo, autorização no servidor, registros de auditoria e persistência da aprovação. |
| `app/(app)/calculus/page.tsx`, `components/calculus-dashboard.tsx`, `components/app-nav.tsx` | Módulo responsivo e acesso pelos menus de coach e atleta. |
| `components/coach-athlete-editor.tsx`, `app/(app)/coach/atletas/[id]/page.tsx` | Painel de permissões na ficha e abertura da proposta selecionada no editor. |
| `lib/coach-service.ts`, `lib/coach-editor.ts` | Reutilização de `CoachDraft` e `CoachPublication`, verificação de conflito, bloqueio de publicação por triagem de saúde e limites de duração, revisão e autoria. |
| `lib/training-structure.ts`, `lib/training-types.ts`, `lib/training-zones.ts` | Origem, protocolo e versão na estrutura já usada em treinos. Zonas oficiais optativas no perfil; FC informada mantém precedência no modo por FC. |
| `lib/profile-public.ts` | Protege o registro de zonas do acesso por rotas genéricas do perfil. |
| `prisma/schema.prisma` e migração `20261130120000_calculus` | Acrescentam `CalculusAssessment` para resultados históricos, permissões em `CoachAthlete` e zonas oficiais em `AthleteProfile`. |
| `lib/export-builders.ts`, `app/api/plan/export/route.ts`, planilha do app | Mantêm os geradores existentes e corrigem as instruções sobre TCX. |
| `tests/calculus.test.ts`, `scripts/calculus-excel-oracle.ps1`, `scripts/calculus-smoke.mjs` | Testes matemáticos, recálculo independente no Excel e integração HTTP com PostgreSQL isolado. |

## Inventário da pasta de trabalho

| Aba | Visibilidade | Células com fórmula | Uso |
| --- | --- | ---: | --- |
| INICIO | Visível | 0 | Navegação e atribuição de autoria. |
| AVALIAÇÃO INICIAL | Visível | 296 | Antropometria, soma de dobras, ritmo, VO₂ extrapolado e classificação. |
| TREINOS PRONTOS | Visível | 517 | Calendário por blocos de quatro semanas, parâmetros, alocação de km, códigos e montagem textual dos treinos. Inclui 263 fórmulas matriciais e grupos de colunas auxiliares ocultas. |
| TESTE DE CORRIDA | Visível | 37 | Oito protocolos, VDOT, velocidade, zonas, previsões e uma grade manual em branco. |
| TESTE DE VELOCIDADE CRÍTICA | Visível | 59 | Três tempos e cálculo operacional de dois pontos, zonas e previsões. |
| TEMPO DE CORRIDA | Oculta | 29 | Previsões de 3, 5, 10, 15, 21 e 42 km e faixas auxiliares. |
| PROTOCOLOS | Oculta | 480 | Códigos, classificações, fases, objetivos e constantes. |
| MOTOR V11 | Oculta | 472 | Parâmetros por nível e objetivo, microciclos, polimento e seleção de protocolos. |
| PISO CORRIDA | Oculta | 24 | Caminhada, corrida e transição. |
| **Total** | | **1.914** | A contagem inclui fórmulas compartilhadas e matriciais apontadas pelo XML do arquivo. |

O recálculo foi executado em memória no Excel com `CalculateFullRebuild`, arquivo original em modo somente leitura e quatro perfis fictícios. Os resultados de referência ficam em `tests/fixtures/calculus-excel.json`. A grade manual da planilha contém cabeçalhos e campos livres. O Calculus usa o editor do coach para essa função.

## Matriz de rastreabilidade dos cálculos centrais

| Aba e células | Fórmula ou dependência | Função nativa | Esperado no Excel | Obtido no Gotri | Diferença |
| --- | --- | --- | --- | --- | --- |
| TESTE DE CORRIDA D5:D7, M4, C8 | Tabela Y5:AB12 fixa distância ou tempo. Em minutos, `(-4,6 + 0,182258v + 0,000104v²)/(0,8 + 0,1894393e^(-0,012778t) + 0,2989558e^(-0,1932605t))`. | `runAssessment` | 38,1931341334 para 2,5 km em 12:00 | 38,1931341334 | < 10⁻⁸ |
| TESTE DE CORRIDA C9:C12 | Cortes de PROTOCOLOS por referência, tempo ÷ distância e distância ÷ tempo. | `classify`, `trainingLevel`, `runAssessment` | Aceitável, 288 s/km, 12,5 km/h, intermediário | Aceitável, 288 s/km, 12,5 km/h, intermediário | 0 na precisão apresentada |
| TESTE DE CORRIDA P12:P18 | Raiz positiva da equação quadrática de custo e multiplicadores de 0,60 a 1,10. | `danielsSpeed`, `paceZones` | Conferidos nos quatro casos do arquivo de referência | Mesmos valores | < 10⁻⁸ |
| AVALIAÇÃO INICIAL B28, B33:B35, U4:U8 | Soma das quatro dobras, ritmo e `(distância projetada em 12 min − 504,9)/44,73`. | `recordCalculusAssessment`, `extrapolatedCooper` | 288 s/km e 44,6031746032 no caso de 2,5 km em 12:00 | 288 s/km e 44,6031746032 | < 10⁻⁸ |
| TESTE DE VELOCIDADE CRÍTICA B13 | `(distância₁₆₀₀ − distância₄₀₀)/(tempo₁₆₀₀ − tempo₄₀₀)`. | `criticalAssessment` | 15,4285714286 km/h para 1:20 e 6:00 | 15,4285714286 km/h | < 10⁻⁸ |
| TEMPO DE CORRIDA E2:E7 e TESTE DE CORRIDA C22:C27 | Pace medido × distância × fator de previsão. Fatores 1, 1, 1,05, 1,10, 1,15 e 1,17. | `raceEstimates`, `raceCalculator` | 14.152,32 s para 42 km no exemplo de 2,5 km em 12:00 | 14.152,32 s | < 10⁻⁸ |
| TEMPO DE CORRIDA B6, B8:B9, I12:I23 | VO₂ extrapolado, pace e referências de velocidade 0,80/0,90/1,00/1,15/1,20. | `raceCalculator` | 12,5 km/h de referência para 2,5 km em 12:00 | 12,5 km/h | 0 |
| PISO CORRIDA B5, B6, F3, D9:H13 e A15 | `(VO₂−3,5)/3,333`, piso padrão 6 km/h, corte de locomoção e zonas teóricas. | `runningFloor`, `paceZones` | 4,950495… km/h para VO₂ 20, alternância de 1 min/2 min | 4,950495… km/h, 1 min/2 min | 0 na precisão apresentada |
| TREINOS PRONTOS D9, AB18 e Q31 | Cortes por referência, interpolação do fator individual 0,75–1,00, base por nível, frequência e objetivo. | `trainingLevel`, `calculusCalendar` | Volumes iniciais 24/39/59/11 km | 24/39/59/11 km | 0 |
| MOTOR V11 B12:B26, A30:N53 | Progressão sobre volume-base, multiplicadores de fase, descarga e polimento, teto e protocolos. | `calculusCalendar` | 41 linhas de fases, volumes e códigos | 41 equivalentes | 0 nos campos comparados |
| TREINOS PRONTOS Q28:Q30, J24:P27, linhas de km | Preferência por fim de semana, espaçamento, km por tipo, tetos, arredondamento e correção. | `generateCalculusPlan`, `pickDays`, `allocateDistance` | 161 sessões nos quatro cenários | 161 sessões com códigos, dias e km iguais | 0 nesses campos |
| TREINOS PRONTOS B27:H27 e linhas equivalentes | Fórmulas de texto e estrutura, tempos ou distâncias, recuperações e regras por código. | `plannedSession` | Textos completos e alternativas abertas na célula | Blocos executáveis e distâncias em metros | 14 sessões intervaladas conferidas em número de repetições, metros por bloco, recuperação, aquecimento e volta à calma. A paridade integral dos blocos permanece delimitada aos campos e casos comparados. |

## Diferenças de método e de implementação

- A aba de velocidade crítica exibe B13 como resultado. A terceira distância alimenta a avaliação do split. O cálculo auxiliar de regressão de três pontos em O23 depende de referências quebradas em N20/O20. A regressão auxiliar ficou fora da prescrição.
- A planilha alterna entre VDOT e VO₂ extrapolado a partir de teste equivalente de 12 minutos. O app mantém os dois nomes e métodos. As categorias por referência usam os pontos de corte da planilha e requerem validação profissional antes de serem interpretadas como classificação clínica.
- A planilha usa a referência linear do piso em PISO CORRIDA e a referência de Daniels em TREINOS PRONTOS. O módulo mantém as duas referências. O piso informa locomoção e o pace exportado continua ligado ao bloco prescrito.
- As previsões usam 21 e 42 km, enquanto as sessões de prova do motor usam 21,1 e 42,2 km. Quando a prova está cadastrada, o app permite recuperar a data. Sem data, a reprodução do motor pode usar o dia do longão da última semana para a sessão-alvo.
- A planilha aplica descarga de 25% e tabelas de polimento distintas conforme a duração. O Calculus mantém os coeficientes do V11. O motor atual do Gotri continua disponível com a própria lógica de carga, métricas e distribuição.
- Fartlek aberto foi convertido em repetições explícitas para exportação. O F03 usa a pirâmide de 1–2–3–2–1 minutos, de Z3 a Z5 e de volta a Z3. Nos blocos com faixa mista, o alvo de pace preserva os dois limites e a etiqueta usa a zona superior para manter a compatibilidade com o resumo do Gotri. O editor pode ajustar a sessão. Elementos de Excel como impressão, hiperlinks de navegação e células de texto livre foram representados pelo fluxo do app. Ainda há diferenças na transcrição detalhada de instruções técnicas e em alternativas específicas de texto que o Excel deixa em aberto. O coach pode fixar uma distância na prévia e o motor redistribui o volume restante.
- A versão nativa verifica disponibilidade da triagem, relatos de saúde, entradas fora da faixa de referência e conflito com corridas publicadas. Esses controles são independentes da equivalência com o Excel. A compatibilidade numérica não é validação científica ou liberação para prescrição.

O Excel instalado retorna #NOME? ao avaliar LAMBDA, erro que a fórmula de descrição envolve em SEERRO. Nos quatro cenários, 159 descrições ficaram vazias e as duas descrições de prova foram exibidas. Para validar os intervalados, as variáveis numéricas do LET em TREINOS PRONTOS!B27 foram recalculadas diretamente no Excel, separadas das funções que formatam o texto. As referências estão em tests/fixtures/calculus-excel-intervals.json.

## Exportação e compatibilidade

| Destino | Disponível para treinos do Calculus |
| --- | --- |
| PDF | Sessão e planejamento no exportador existente, incluindo intervalo de semanas quando selecionado. |
| Garmin | FIT Workout com etapas, distâncias e metas de velocidade. O arquivo foi decodificado com o SDK da Garmin. A importação no relógio depende do modelo. A sincronização direta de treinos no Garmin Connect exige acesso Enterprise à Training API. [FIT Workout](https://developer.garmin.com/fit/file-types/workout) · [Garmin Training API](https://developer.garmin.com/gc-developer-program/enterprise/training-api/) |
| TrainingPeaks | A biblioteca documenta importação ZWO. TCX de treino não é um formato de importação planejada documentado por ela. O ZWO de corrida do Gotri não assegura a mesma representação de metas de pace e distância do FIT. [Importação de treinos planejados](https://help.trainingpeaks.com/hc/en-us/articles/32432105650573-Import-Planned-Workouts-into-TrainingPeaks) |
| COROS, Polar, Suunto | Fabricantes documentam transporte de treinos por parceiros. Compatibilidade de arquivo local e sincronização física do Calculus dependem de validação no dispositivo e da integração escolhida. [COROS](https://support.coros.com/hc/en-us/articles/360044426251-How-to-Follow-Structured-Workouts-on-COROS-Watches) · [Polar](https://support.polar.com/en/support/how_can_i_automatically_sync_my_data_from_polar_flow_to_trainingpeaks) · [Suunto](https://origin-www.suunto.com/en-im/Support/faq-articles/suuntoplus/how-do-i-get-started-with-guides-from-trainingpeaks/) |
| Apple Watch | O WorkoutKit oferece sincronização mediante autorização por app nativo. A PWA atual não inclui esse conector. [WorkoutKit](https://developer.apple.com/documentation/workoutkit) |
| Intervals.icu | As sessões publicadas entram no fluxo de exportação do plano. O conector já existente precisa da autorização do atleta e de validação com conta real. [API de treinos planejados](https://forum.intervals.icu/t/uploading-planned-workouts-to-intervals-icu/63624) |

## Verificação e distribuição

Execute `npm test`, `npm run typecheck` e `npm run lint`. Para integração, suba o app com PostgreSQL isolado e execute `node scripts/calculus-smoke.mjs` com a mesma `DATABASE_URL` usada pelo servidor e `INTEGRATION_SMOKE_BASE` apontando para o endereço local. O script aceita apenas bancos locais `r10tri_test` ou `r10tri_ci`. Use `scripts/calculus-excel-oracle.ps1 -Workbook <caminho> -Output <json>` com Excel de desktop para recalcular os quatro cenários.

Validação local: 268 testes automatizados, 12 cenários de integração do Calculus, 22 da Área do Coach e 33 cenários gerais. A migração foi aplicada em banco vazio e sobre um banco com vínculo e perfil já registrados. Cobertura do núcleo matemático e de prescrição: 96,97% das linhas e 91,47% dos desvios condicionais. No Chrome, os formulários de avaliação e prévia foram exercitados com conta fictícia, e o layout foi verificado nas larguras de 390, 768 e 1.440 px.

A autoria indicada em INICIO é de Felipe Lobato. O arquivo de origem e os dados da avaliação de exemplo não fazem parte do repositório. A reprodução de tabelas e materiais do arquivo em distribuição pública ou comercial requer esclarecimento dos direitos aplicáveis e da autorização do titular. O responsável pelo Gotri confirmou a autorização para distribuir o material usado pelo módulo. A migração foi testada em banco isolado. A validação FIT confirma a estrutura dos arquivos pelo SDK. Testes em relógios físicos ainda estão pendentes. [Lei 9.610/1998, art. 8º](https://planalto.gov.br/ccivil_03/leis/l9610.htm)
