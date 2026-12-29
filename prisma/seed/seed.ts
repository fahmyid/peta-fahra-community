import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
async function main(){const email=process.env.OWNER_EMAIL ?? 'owner@example.com'; const user=await prisma.user.upsert({where:{email},update:{},create:{email,displayName:'Pemilik Peta Community'}}); await prisma.workspace.upsert({where:{slug:'community-local'},update:{},create:{name:'Ruang kerja pribadi',slug:'community-local',ownerId:user.id,members:{create:{userId:user.id,role:'OWNER'}}}});}
main().finally(()=>prisma.$disconnect());
