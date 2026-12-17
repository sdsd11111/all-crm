const { PrismaClient } = require('@prisma/client');
const p = new PrismaClient();

async function main() {
  const customer = await p.customer.findUnique({
    where: { id: '4e51a5e2-9570-491e-a1de-0dcfb0475875' },
    include: { tenant: true, wallets: true }
  });
  console.log('Customer info:', customer.name, customer.phone);

  // Ajustar la fecha de vencimiento a exactamente 3 días a futuro (por ejemplo 2.8 días para que Math.ceil sea 3)
  const targetExpiry = new Date(Date.now() + (3 * 24 * 60 * 60 * 1000) - (3 * 60 * 60 * 1000));
  console.log('Setting new expiry to:', targetExpiry.toISOString());
  
  await p.customer.update({
    where: { id: '4e51a5e2-9570-491e-a1de-0dcfb0475875' },
    data: { membershipExpiry: targetExpiry }
  });

  // Asegurar o recargar el wallet de FitZone Demo con $5.00 para probar el formato completo con saldo y vigencia
  let wallet = customer.wallets.find(w => w.tenantId === customer.tenantId);
  if (!wallet) {
    wallet = await p.wallet.create({
      data: {
        tenantId: customer.tenantId,
        customerId: customer.id,
        balance: 5.00
      }
    });
    console.log('Wallet created with $5.00');
  } else {
    await p.wallet.update({
      where: { id: wallet.id },
      data: { balance: 5.00 }
    });
    console.log('Wallet updated to $5.00');
  }

  // Eliminar cualquier transacción previa de deduplicación para que pase la prueba
  const deletedTxs = await p.walletTransaction.deleteMany({
    where: {
      walletId: wallet.id,
      referenceId: {
        startsWith: `MEMBERSHIP_EXPIRY_3DAYS_${customer.id}`
      }
    }
  });
  console.log('Deleted previous dedup txs:', deletedTxs.count);
}

main()
  .catch(console.error)
  .finally(() => p.$disconnect());
