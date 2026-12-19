import type { ReactNode } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { CatalogStackParamList } from '../types';
import { PagerGestureBoundary } from '../components/bottom-tabs-pager/PagerGestureBoundary';
import SubCategoryScreen from '../screens/SubCategoryScreen';
import ProductsScreen   from '../screens/ProductsScreen';
import BonpreuProductsScreen from '../screens/BonpreuProductsScreen';
import CarrefourProductsScreen from '../screens/CarrefourProductsScreen';
import BonareaProductsScreen from '../screens/BonareaProductsScreen';
import ConsumProductsScreen from '../screens/ConsumProductsScreen';
import DiaProductsScreen from '../screens/DiaProductsScreen';
import SorliProductsScreen from '../screens/SorliProductsScreen';
import EljamonProductsScreen from '../screens/EljamonProductsScreen';
import CondisProductsScreen from '../screens/CondisProductsScreen';
import AmetllerProductsScreen from '../screens/AmetllerProductsScreen';
import AldiProductsScreen from '../screens/AldiProductsScreen';
import LidlProductsScreen from '../screens/LidlProductsScreen';
import HiperberProductsScreen from '../screens/HiperberProductsScreen';
import BmProductsScreen from '../screens/BmProductsScreen';
import GadisProductsScreen from '../screens/GadisProductsScreen';
import FroizProductsScreen from '../screens/FroizProductsScreen';
import AhorramasProductsScreen from '../screens/AhorramasProductsScreen';
import HiperdinoProductsScreen from '../screens/HiperdinoProductsScreen';
import AlcampoProductsScreen from '../screens/AlcampoProductsScreen';
import PlusfrescProductsScreen from '../screens/PlusfrescProductsScreen';
import TapestryProductsScreen from '../screens/TapestryProductsScreen';

const CatalogStack = createNativeStackNavigator<CatalogStackParamList>();

function pagerScreenLayout({ children }: { children: ReactNode }) {
  return <PagerGestureBoundary>{children}</PagerGestureBoundary>;
}

export default function CatalogBrowserStack({ renderHome }: { renderHome: () => ReactNode }) {
  return (
    <CatalogStack.Navigator screenOptions={{ headerShown: false }} screenLayout={pagerScreenLayout}>
      <CatalogStack.Screen name="CatalogHome">{renderHome}</CatalogStack.Screen>
      <CatalogStack.Screen name="SubCategory" component={SubCategoryScreen} />
      <CatalogStack.Screen name="Products"    component={ProductsScreen} />
      <CatalogStack.Screen name="BonpreuProducts" component={BonpreuProductsScreen} />
      <CatalogStack.Screen name="CarrefourProducts" component={CarrefourProductsScreen} />
      <CatalogStack.Screen name="BonareaProducts" component={BonareaProductsScreen} />
      <CatalogStack.Screen name="ConsumProducts" component={ConsumProductsScreen} />
      <CatalogStack.Screen name="DiaProducts" component={DiaProductsScreen} />
      <CatalogStack.Screen name="SorliProducts" component={SorliProductsScreen} />
      <CatalogStack.Screen name="EroskiProducts" component={TapestryProductsScreen} />
      <CatalogStack.Screen name="CapraboProducts" component={TapestryProductsScreen} />
      <CatalogStack.Screen name="CondisProducts" component={CondisProductsScreen} />
      <CatalogStack.Screen name="AmetllerProducts" component={AmetllerProductsScreen} />
      <CatalogStack.Screen name="AldiProducts" component={AldiProductsScreen} />
      <CatalogStack.Screen name="LidlProducts" component={LidlProductsScreen} />
      <CatalogStack.Screen name="HiperberProducts" component={HiperberProductsScreen} />
      <CatalogStack.Screen name="BmProducts" component={BmProductsScreen} />
      <CatalogStack.Screen name="EljamonProducts" component={EljamonProductsScreen} />
      <CatalogStack.Screen name="GadisProducts" component={GadisProductsScreen} />
      <CatalogStack.Screen name="FroizProducts" component={FroizProductsScreen} />
      <CatalogStack.Screen name="AhorramasProducts" component={AhorramasProductsScreen} />
      <CatalogStack.Screen name="HiperdinoProducts" component={HiperdinoProductsScreen} />
      <CatalogStack.Screen name="AlcampoProducts" component={AlcampoProductsScreen} />
      <CatalogStack.Screen name="PlusfrescProducts" component={PlusfrescProductsScreen} />
    </CatalogStack.Navigator>
  );
}
