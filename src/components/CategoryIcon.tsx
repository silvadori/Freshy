import {
  Apple,
  Beef,
  Carrot,
  Croissant,
  CupSoda,
  Fish,
  Milk,
  Package,
  Snowflake,
  Utensils,
  Wheat,
} from 'lucide-react';
import type { CategoryId } from '../types/freshy.ts';

interface CategoryIconProps {
  categoryId: CategoryId;
  className?: string;
}

export function CategoryIcon({ categoryId, className = 'w-5 h-5' }: CategoryIconProps) {
  switch (categoryId) {
    case 'dairy':
      return <Milk className={className} />;
    case 'fruits':
      return <Apple className={className} />;
    case 'vegetables':
      return <Carrot className={className} />;
    case 'meat':
      return <Beef className={className} />;
    case 'seafood':
      return <Fish className={className} />;
    case 'bakery':
      return <Croissant className={className} />;
    case 'beverages':
      return <CupSoda className={className} />;
    case 'canned':
      return <Package className={className} />;
    case 'frozen':
      return <Snowflake className={className} />;
    case 'pantry_dry':
      return <Wheat className={className} />;
    case 'other':
    default:
      return <Utensils className={className} />;
  }
}
