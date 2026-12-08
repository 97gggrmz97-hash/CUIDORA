# Backup automático — homologação CUIDORA

Escopo: projeto cuidora-99c77, banco (default), documentos sintéticos das duas contas autorizadas. Rejeita outros caminhos, campos ou volumes acima dos limites; não é backup clínico integral, não inclui Authentication, índices, regras nem arquivos.

## Ativação pendente
1. Criar identidade dedicada de leitura no Google Cloud do projeto de homologação; atribuir somente Cloud Datastore Viewer (roles/datastore.viewer), sem Owner/Editor. Preferir identidade federada para operação definitiva; esta versão suporta JSON de conta de serviço dedicado, apenas no cofre de variáveis do servidor. Nunca compartilhar no chat ou GitHub.
2. Criar armazenamento Blob privado dedicado; obter token exclusivo do store.
3. Configurar em ambiente protegido da Vercel: FIREBASE_BACKUP_READER_JSON, FIREBASE_BACKUP_BLOB_TOKEN, FIREBASE_BACKUP_KEY (32 bytes aleatórios codificados em base64), CRON_SECRET (aleatório, ao menos 32 caracteres). Guardar chave de recuperação em cofre independente e restringir acesso.
4. Manter FIREBASE_BACKUP_ENABLED ausente/false até conferir permissões. Ativar somente para homologação e testar chamada autorizada. Não publicar na produção sem revisão.
5. Cron proposto: dias 1 e 15, 06:00 UTC (03:00 Brasília), em deployment de produção aprovado ou projeto Vercel dedicado à homologação. Preview não executa cron automaticamente. Manter o cron anterior separado.
6. Validar com documento fictício persistente, conferir contagem e leitura posterior do Blob. Resposta empty_verified significa cópia vazia, não recuperação comprovada. Histórico: GET /api/firebase-backup?mode=history com autorização de servidor; não enviar secret a navegador. Registros privados de sucesso/falha, sem campos dos documentos. Falha de armazenamento pode impedir registro; monitoramento externo ainda necessário.
7. Restauração integral exige projeto de recuperação distinto, identidade separada de escrita, teste de não sobrescrita, verificação de conteúdo e metadados. O job atual verifica descriptografia e igualdade do arquivo armazenado, não restaura documentos automaticamente.
8. Antes de prontuários reais: arquitetura definitiva, política de retenção/rotação e limites, armazenamento independente, monitoramento e alertas, testes de recuperação, auditoria LGPD, consentimentos e controles de acesso. Não ampliar a allowlist deste protótipo para dados reais.

Testes locais: node --test backup/firebase-snapshot.test.mjs. Sem rede, com respostas simuladas.