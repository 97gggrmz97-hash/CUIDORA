# Portal de agendamento e Firebase

## Fluxo definitivo (branch de validação)

- O paciente adulto ou representante utiliza a conta Firebase já existente, com e-mail verificado, e um convite individual aprovado pela profissional. Cada operação revalida vínculo, e-mail, responsável legal, prontuário ativo, clínica, ambiente, aprovação e época de autorização.
- Em Portal do paciente no painel profissional, publique datas, intervalos e valores. O paciente abre **Meus agendamentos** em seu vínculo aprovado: consulta horários, reserva, confirma, reagenda ou cancela. Os atendimentos aparecem na mesma agenda profissional, sem criar prontuário duplicado. A profissional pode abrir o prontuário, publicar e retirar horários, confirmar, reagendar, cancelar, registrar realização ou falta.
- Todas as reservas usam o índice de horários compartilhado com a agenda manual. A confirmação, o reagendamento e o cancelamento são versionados; as alterações de horário, índice, lançamento pendente e auditoria são transacionais. Uma chave de operação permite repetir uma requisição sem duplicar a reserva. O valor vem do horário publicado, não do navegador.
- São lançamentos a receber, não cobrança online, emissão fiscal ou aplicação automática de pagamento. Recepção com credenciais independentes, pagamentos e notificações externas de agendamento continuam sujeitos a implementação/validação própria. A recepção fictícia não foi promovida à clínica e nenhum acesso de recepção a prontuário foi concedido.
- Agenda e registros existentes continuam nos seus caminhos originais. Horários novos marcados pelo portal têm vínculo explícito com profissional, clínica e ambiente. Nenhum dado da demonstração é transferido.

## Firebase e critérios de liberação

- `firestore.rules` versiona a política fornecida: bloqueio de acesso direto dos clientes ao conteúdo clínico, financeiro, permissões e auditoria, preservando somente o diagnóstico sintético autorizado. O serviço usa Admin SDK e controles de autorização próprios. Não basta publicar regras para validar o servidor.
- `npm test`: testes unitários/transacionais com dados fictícios.
- CI: emuladores descartáveis `demo-cuidora` (Authentication e Firestore), concorrência, tentativas de acesso direto e cross-clinic. A autenticação do paciente usa token do emulador; o segundo fator da profissional é simulado no ensaio e precisa ser validado com o provedor definitivo.
- Teste isolado opcional do Firebase configurado: `node scripts/verify-clinical.mjs` em ambiente autorizado, com dados fictícios, sem alteração de registros existentes. O script também verifica restauração privada. `node scripts/registration-readiness.mjs` compara a política ativa com a versionada e consulta a configuração MFA.
- Só liberar após verificar as regras ativas, autenticação com MFA de conta profissional real de teste, bloqueio de acessos de outras clínicas, integração do portal com dados fictícios isolados, configuração de chaves e backup/restauração. Os dois flags globais e a habilitação individual permanecem protegidos. Não use o emulador em produção.
- Sem execução destes testes no Firebase configurado, não afirmar que a infraestrutura ativa ou a restauração integral dos prontuários reais foi validada. O backup agendado existente valida amostra sintética, não um backup integral da produção.

Referências técnicas: [Firebase Authentication Emulator](https://firebase.google.com/docs/emulator-suite/connect_auth), [testes de regras](https://firebase.google.com/docs/rules/unit-tests).

## Demonstração (preservada)

No painel de demonstração, Portal e recepção continua usando dados fictícios e código temporário revogável; não utiliza os prontuários ou a agenda definitivos.
