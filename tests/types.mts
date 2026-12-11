import { createClient, type Page } from '@cyanstudios/sdk';
import { auth } from '@cyanstudios/sdk/auth';
import { storage } from '@cyanstudios/sdk/storage';
interface Product { id: number; name: string; price: number; description: string | null }
interface Database { products: Product }
const cyan = createClient<Database>('http://localhost:8080');
const products: Promise<Product[]> = cyan.list('products');
const product: Promise<Product> = cyan.get('products', 1);
const page: Promise<Page<Product>> = cyan.listPage('products', { filter: { price: { gte: 10 } } });
cyan.create('products', { name: 'Shirt', description: null });
cyan.update('products', 1, { price: 10 });
auth.signin(cyan, 'a@example.com', 'password');
storage.upload(cyan, new Blob(), { collection: 'products', recordId: 1, field: 'image' });
// @ts-expect-error unknown collection
cyan.list('orders');
// @ts-expect-error incorrect field type
cyan.update('products', 1, { price: 'free' });
// @ts-expect-error unknown write field
cyan.create('products', { typo: true });
// @ts-expect-error backend files need a record target
storage.upload(cyan, new Blob());
void [products, product, page];
